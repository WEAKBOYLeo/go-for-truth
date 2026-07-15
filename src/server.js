#!/usr/bin/env node
import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, validateCompetitionConfig } from './config/env.js';
import { verify } from './core/orchestrator.js';
import { createTaskStore, serializeTask } from './web/taskStore.js';
import { createTaskManager } from './web/taskManager.js';
import { serveTaskEvents } from './web/sse.js';
import { serveStatic } from './web/staticFiles.js';
import { normalizeBudgetMode } from './runtime/budget.js';

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const CWD = process.cwd();
const TASK_ID_PATTERN = /^verify_[a-z0-9_-]{8,80}$/;

export function createApp(options = {}) {
  const cwd = options.cwd || CWD;
  const taskStore = options.taskStore || createTaskStore(options.taskStoreOptions);
  const taskManager = options.taskManager || createTaskManager({ taskStore, cwd, verifyRunner: options.verifyRunner, maxConcurrent: options.maxConcurrent, maxQueued: options.maxQueued });
  const services = { taskStore, taskManager };
  return createServer(async (request, response) => {
    try {
      await routeRequest(request, response, cwd, services);
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.code || 'internal_error', message: error.message, details: error.details || {} });
    }
  });
}

async function routeRequest(request, response, cwd, services) {
  const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
  setCorsHeaders(response);
  if (request.method === 'OPTIONS') return sendEmpty(response, 204);

  if (request.method === 'GET' && url.pathname === '/health') {
    const config = loadConfig({ cwd });
    const competition = validateCompetitionConfig(config);
    return sendJson(response, 200, {
      status: 'ok', service: 'gonka-truth-agent-v4', schemaVersion: 'v4', runtimeProfile: config.runtimeProfile,
      runMode: config.useMocks ? 'mock' : config.modelProvider === 'routing' ? 'model_routing_debug' : config.modelProvider,
      competitionReady: competition.competitionReady, checks: competition.checks, readinessReasons: competition.reasons,
      budgetMode: normalizeBudgetMode(config.budgetMode), outputLanguage: config.outputLanguage, stageLogLevel: config.stageLogLevel,
      web: { enabled: true, ...services.taskManager.stats() },
    });
  }

  if (request.method === 'POST' && url.pathname === '/api/verifications') {
    const body = await readJsonBody(request);
    const config = loadConfig({ cwd });
    const input = validateVerificationInput(body);
    if (config.competitionMode) {
      const readiness = validateCompetitionConfig(config);
      if (!readiness.competitionReady) return sendJson(response, 503, { error: 'competition_config_invalid', message: 'Competition runtime is not ready.', details: readiness });
    }
    const budgetMode = validateBudgetMode(body.budgetMode);
    const language = validateLanguage(body.language);
    const task = services.taskManager.create({ ...input, budgetMode, language });
    return sendJson(response, 202, {
      taskId: task.id, status: task.status, createdAt: task.createdAt, language, budgetMode,
      eventsUrl: `/api/verifications/${task.id}/events`, snapshotUrl: `/api/verifications/${task.id}`,
      reportUrl: `/api/verifications/${task.id}/report`,
    });
  }

  const taskMatch = url.pathname.match(/^\/api\/verifications\/([^/]+)$/);
  if (request.method === 'GET' && taskMatch) {
    const taskId = validateTaskId(taskMatch[1]);
    const task = services.taskStore.get(taskId);
    if (!task) return sendJson(response, 404, { error: 'task_not_found', message: 'Verification task not found.' });
    return sendJson(response, 200, serializeTask(task));
  }

  const eventMatch = url.pathname.match(/^\/api\/verifications\/([^/]+)\/events$/);
  if (request.method === 'GET' && eventMatch) {
    const taskId = validateTaskId(eventMatch[1]);
    if (!services.taskStore.get(taskId)) return sendJson(response, 404, { error: 'task_not_found', message: 'Verification task not found.' });
    serveTaskEvents(request, response, services.taskStore, taskId, url.searchParams.get('after'));
    return;
  }

  const taskReportMatch = url.pathname.match(/^\/api\/verifications\/([^/]+)\/report$/);
  if (request.method === 'GET' && taskReportMatch) {
    const taskId = validateTaskId(taskReportMatch[1]);
    const task = services.taskStore.get(taskId);
    if (!task) return sendJson(response, 404, { error: 'task_not_found', message: 'Verification task not found.' });
    if (task.status !== 'completed' || !task.report) return sendJson(response, 409, { error: 'report_not_ready', message: 'Verification report is not ready.' });
    return sendJson(response, 200, task.report);
  }

  if (request.method === 'POST' && url.pathname === '/verify') {
    const body = await readJsonBody(request);
    const input = validateVerificationInput(body);
    const budgetMode = validateBudgetMode(body.budgetMode);
    const language = validateLanguage(body.language);
    const verifyOptions = {
      cwd, mock: Boolean(body.mock), piModels: Boolean(body.piModels), modelRouting: Boolean(body.modelRouting),
      modelRoutingPath: body.modelRoutingPath, budgetMode, outputLanguage: language, stageLogLevel: body.stageLogLevel,
    };
    const { report, paths } = await verify({ ...body, ...input, budgetMode, language }, verifyOptions);
    return sendJson(response, 200, {
      reportId: report.id, status: 'done', schemaVersion: report.schemaVersion, runMode: report.runMode,
      degradationStatus: report.degradationStatus, truthScore: report.truthScore, verdict: report.overallVerdict, paths, report,
    });
  }

  if (request.method === 'GET' && url.pathname === '/reports') {
    return sendJson(response, 200, { reports: await listReports(cwd) });
  }

  const reportMatch = url.pathname.match(/^\/reports\/([^/]+)$/);
  if (request.method === 'GET' && reportMatch) {
    const id = decodeURIComponent(reportMatch[1]);
    if (!/^[A-Za-z0-9T_.:-]+$/.test(id)) return sendJson(response, 400, { error: 'invalid_report_id' });
    const format = url.searchParams.get('format') || extname(id).slice(1) || 'json';
    return sendReport(response, cwd, id.replace(/\.(json|md|html)$/i, ''), format);
  }

  if (request.method === 'GET' && await serveStatic(response, resolve(cwd, 'public'), url.pathname)) return;
  return sendJson(response, 404, { error: 'not_found' });
}

function validateVerificationInput(body = {}) {
  const inputType = body.inputType || (body.url ? 'url' : 'text');
  if (!['text', 'url'].includes(inputType)) { const error = new Error('inputType must be text or url.'); error.statusCode = 400; error.code = 'invalid_request'; throw error; }
  if (inputType === 'text') return { inputType, text: validateVerificationText(body.text) };
  if (body.text) { const error = new Error('text and url are mutually exclusive.'); error.statusCode = 400; error.code = 'invalid_request'; throw error; }
  if (typeof body.url !== 'string') { const error = new Error('url must be a string.'); error.statusCode = 400; error.code = 'invalid_request'; throw error; }
  const url = body.url.trim();
  try { const parsed = new URL(url); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(); } catch { const error = new Error('url must be a valid HTTP/HTTPS URL.'); error.statusCode = 400; error.code = 'invalid_request'; throw error; }
  if (url.length > 2048) { const error = new Error('url must not exceed 2048 characters.'); error.statusCode = 400; error.code = 'invalid_request'; throw error; }
  return { inputType, url };
}

function validateVerificationText(value) {
  if (typeof value !== 'string') { const error = new Error('text must be a string.'); error.statusCode = 400; error.code = 'invalid_request'; throw error; }
  const text = value.trim();
  if (text.length < 10 || text.length > 10_000) { const error = new Error('Text must contain 10-10000 characters.'); error.statusCode = 400; error.code = 'invalid_request'; throw error; }
  return text;
}

function validateBudgetMode(value = 'medium') {
  if (!['fast', 'medium', 'forever', 'normal', 'strict'].includes(value)) {
    const error = new Error('budgetMode must be fast, medium, or forever.'); error.statusCode = 400; error.code = 'invalid_request'; throw error;
  }
  return normalizeBudgetMode(value);
}

function validateLanguage(value = 'zh') {
  if (!['zh', 'en'].includes(value)) {
    const error = new Error('language must be zh or en.'); error.statusCode = 400; error.code = 'invalid_request'; throw error;
  }
  return value;
}

function validateTaskId(value) {
  const id = decodeURIComponent(value);
  if (!TASK_ID_PATTERN.test(id)) { const error = new Error('Invalid verification task ID.'); error.statusCode = 400; error.code = 'invalid_task_id'; throw error; }
  return id;
}

async function readJsonBody(request) {
  const chunks = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 1_000_000) { const error = new Error('Request body exceeds 1MB limit.'); error.statusCode = 413; error.code = 'request_too_large'; throw error; }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { const error = new Error('Invalid JSON body.'); error.statusCode = 400; error.code = 'invalid_json'; throw error; }
}

async function listReports(cwd) {
  const reportsDir = getReportsDir(cwd);
  let files = [];
  try { files = await readdir(reportsDir); } catch { return []; }
  const reports = [];
  for (const file of files.filter((item) => item.endsWith('.json')).sort().reverse().slice(0, 50)) {
    try {
      const filePath = join(reportsDir, file);
      const [content, fileStat] = await Promise.all([readFile(filePath, 'utf8'), stat(filePath)]);
      const report = JSON.parse(content); const id = report.id || file.replace(/\.json$/, '');
      reports.push({
        id, createdAt: report.createdAt || fileStat.mtime.toISOString(), schemaVersion: report.schemaVersion || 'unknown',
        inputSummary: String(report.input?.text || report.input?.normalizedText || '').slice(0, 140),
        truthScore: report.truthScore, verdict: report.overallVerdict, runMode: report.runMode,
        verificationConfidence: report.finalAggregation?.verificationConfidence ?? report.finalAggregation?.truthScoreCalculation?.verificationConfidence,
        reliabilityStatus: report.reliabilityStatus, degradationStatus: report.degradationStatus,
        evidenceCount: report.eventEvidenceIndex?.evidences?.length || 0, indictmentCount: report.eventIndictmentRoom?.entries?.length || 0,
        urls: { json: `/reports/${id}`, markdown: `/reports/${id}?format=md`, html: `/reports/${id}?format=html` },
      });
    } catch { /* Ignore malformed artifacts. */ }
  }
  return reports;
}

async function sendReport(response, cwd, id, format) {
  const reportsDir = getReportsDir(cwd);
  const safeFormat = ['json', 'md', 'html'].includes(format) ? format : 'json';
  const path = resolve(reportsDir, `${id}.${safeFormat}`);
  if (!path.startsWith(`${resolve(reportsDir)}/`)) return sendJson(response, 400, { error: 'invalid_report_id' });
  try { await stat(path); } catch { return sendJson(response, 404, { error: 'report_not_found', id, format: safeFormat }); }
  const contentType = { json: 'application/json; charset=utf-8', md: 'text/markdown; charset=utf-8', html: 'text/html; charset=utf-8' }[safeFormat];
  response.writeHead(200, { 'content-type': contentType, 'x-content-type-options': 'nosniff' });
  createReadStream(path).pipe(response);
}

function getReportsDir(cwd) { return resolve(cwd, loadConfig({ cwd }).reportsDir); }
function sendJson(response, statusCode, payload) { if (response.headersSent) return; setCorsHeaders(response); response.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff' }); response.end(`${JSON.stringify(payload, null, 2)}\n`); }
function sendEmpty(response, statusCode) { response.writeHead(statusCode); response.end(); }
function setCorsHeaders(response) { response.setHeader('access-control-allow-origin', '*'); response.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS'); response.setHeader('access-control-allow-headers', 'content-type,last-event-id'); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  createApp({ cwd: CWD }).listen(PORT, HOST, () => console.log(`Gonka Truth Agent V4 server listening on http://${HOST}:${PORT}`));
}
