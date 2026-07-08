#!/usr/bin/env node
import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config/env.js';
import { verify } from './core/orchestrator.js';

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const CWD = process.cwd();

export function createApp(options = {}) {
  const cwd = options.cwd || CWD;
  return createServer(async (request, response) => {
    try {
      await routeRequest(request, response, cwd);
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.code || 'internal_error', message: error.message });
    }
  });
}

async function routeRequest(request, response, cwd) {
  const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
  setCorsHeaders(response);
  if (request.method === 'OPTIONS') return sendEmpty(response, 204);

  if (request.method === 'GET' && url.pathname === '/health') {
    const config = loadConfig({ cwd });
    return sendJson(response, 200, {
      status: 'ok',
      service: 'gonka-truth-agent-v3',
      schemaVersion: 'v3',
      runMode: config.useMocks ? 'mock' : config.modelProvider,
      budgetMode: config.budgetMode,
      stageLogLevel: config.stageLogLevel,
      reportsDir: resolve(cwd, config.reportsDir),
    });
  }

  if (request.method === 'POST' && url.pathname === '/verify') {
    const body = await readJsonBody(request);
    if (!body.text && !body.url) return sendJson(response, 400, { error: 'invalid_request', message: 'Expected JSON body with text or url.' });
    const options = {
      cwd,
      mock: Boolean(body.mock),
      piModels: Boolean(body.piModels),
      modelRouting: Boolean(body.modelRouting),
      modelRoutingPath: body.modelRoutingPath,
      budgetMode: body.budgetMode,
      stageLogLevel: body.stageLogLevel,
    };
    const { report, paths } = await verify({
      text: body.text,
      url: body.url,
      mock: Boolean(body.mock),
      piModels: Boolean(body.piModels),
      modelRouting: Boolean(body.modelRouting),
      modelRoutingPath: body.modelRoutingPath,
      budgetMode: body.budgetMode,
      stageLogLevel: body.stageLogLevel,
    }, options);
    return sendJson(response, 200, {
      reportId: report.id,
      status: 'done',
      schemaVersion: report.schemaVersion,
      runMode: report.runMode,
      degradationStatus: report.degradationStatus,
      truthScore: report.truthScore,
      verdict: report.overallVerdict,
      paths,
      report,
    });
  }

  if (request.method === 'GET' && url.pathname === '/reports') {
    const reports = await listReports(cwd);
    return sendJson(response, 200, { reports });
  }

  const reportMatch = url.pathname.match(/^\/reports\/([^/]+)$/);
  if (request.method === 'GET' && reportMatch) {
    const id = decodeURIComponent(reportMatch[1]);
    if (!/^[A-Za-z0-9T_.:-]+$/.test(id)) return sendJson(response, 400, { error: 'invalid_report_id' });
    const format = url.searchParams.get('format') || extname(id).slice(1) || 'json';
    return sendReport(response, cwd, id.replace(/\.(json|md|html)$/i, ''), format);
  }

  return sendJson(response, 404, { error: 'not_found' });
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 1_000_000) throw new Error('Request body exceeds 1MB limit.');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const error = new Error('Invalid JSON body.');
    error.statusCode = 400;
    throw error;
  }
}

async function listReports(cwd) {
  const reportsDir = getReportsDir(cwd);
  let files = [];
  try {
    files = await readdir(reportsDir);
  } catch {
    return [];
  }

  const jsonFiles = files.filter((file) => file.endsWith('.json')).sort().reverse();
  const reports = [];
  for (const file of jsonFiles) {
    try {
      const filePath = join(reportsDir, file);
      const [content, fileStat] = await Promise.all([readFile(filePath, 'utf8'), stat(filePath)]);
      const report = JSON.parse(content);
      reports.push({
        id: report.id || file.replace(/\.json$/, ''),
        createdAt: report.createdAt || fileStat.mtime.toISOString(),
        schemaVersion: report.schemaVersion || 'unknown',
        truthScore: report.truthScore,
        verdict: report.overallVerdict,
        runMode: report.runMode,
        degradationStatus: report.degradationStatus,
        paths: {
          json: join(reportsDir, `${report.id || file.replace(/\.json$/, '')}.json`),
          markdown: join(reportsDir, `${report.id || file.replace(/\.json$/, '')}.md`),
          html: join(reportsDir, `${report.id || file.replace(/\.json$/, '')}.html`),
        },
      });
    } catch {
      // Ignore malformed report files so one bad artifact does not break the index.
    }
  }
  return reports;
}

async function sendReport(response, cwd, id, format) {
  const reportsDir = getReportsDir(cwd);
  const safeFormat = ['json', 'md', 'html'].includes(format) ? format : 'json';
  const path = join(reportsDir, `${id}.${safeFormat}`);
  try {
    await stat(path);
  } catch {
    return sendJson(response, 404, { error: 'report_not_found', id, format: safeFormat });
  }
  const contentType = {
    json: 'application/json; charset=utf-8',
    md: 'text/markdown; charset=utf-8',
    html: 'text/html; charset=utf-8',
  }[safeFormat];
  response.writeHead(200, { 'content-type': contentType });
  return createReadStream(path).pipe(response);
}

function getReportsDir(cwd) {
  const config = loadConfig({ cwd });
  return resolve(cwd, config.reportsDir);
}

function sendJson(response, statusCode, payload) {
  if (response.headersSent) return;
  setCorsHeaders(response);
  response.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8' });
  response.end(`${JSON.stringify(payload, null, 2)}\n`);
}

function sendEmpty(response, statusCode) {
  response.writeHead(statusCode);
  response.end();
}

function setCorsHeaders(response) {
  response.setHeader('access-control-allow-origin', '*');
  response.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
  response.setHeader('access-control-allow-headers', 'content-type');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const server = createApp({ cwd: CWD });
  server.listen(PORT, HOST, () => {
    console.log(`Gonka Truth Agent V3 server listening on http://${HOST}:${PORT}`);
  });
}
