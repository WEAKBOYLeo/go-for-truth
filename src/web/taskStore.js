import { randomBytes } from 'node:crypto';
import { CRITICAL_EVENT_TYPES } from './eventTypes.js';
import { createTaskSnapshot, reduceTaskSnapshot } from './taskReducer.js';

export function createTaskStore(options = {}) {
  const tasks = new Map();
  const ttlMs = options.ttlMs ?? Number(process.env.GTA_WEB_TASK_TTL_MS || 21_600_000);
  const maxEvents = options.maxEvents ?? Number(process.env.GTA_WEB_MAX_EVENTS_PER_TASK || 3000);

  function create(input) {
    const createdAt = new Date().toISOString();
    const id = createTaskId();
    const task = {
      id, status: 'queued', input: structuredClone(input), createdAt, updatedAt: createdAt,
      startedAt: null, completedAt: null, currentStage: null, reportId: null, reportPaths: null, report: null, error: null,
      progress: { claimsTotal: 0, claimsCompleted: 0, evidenceCount: 0, indictmentCount: 0, rejectionCount: 0, modelCallCount: 0 },
      snapshot: createTaskSnapshot(), events: [], nextEventSequence: 1, subscribers: new Set(),
    };
    tasks.set(id, task);
    appendEvent(id, { type: 'task.created', payload: { status: 'queued', inputType: input.inputType || 'text', inputLength: input.text?.length || input.url?.length || 0 } });
    return task;
  }

  function get(id) { return tasks.get(id); }

  function appendEvent(id, event) {
    const task = requireTask(id);
    if (isLateEvent(task, event)) return null;
    const sequence = task.nextEventSequence++;
    const envelope = {
      ...structuredClone(event), id: `evt_${String(sequence).padStart(6, '0')}`, sequence, taskId: id,
      timestamp: event.timestamp || new Date().toISOString(), payload: structuredClone(event.payload || {}),
    };
    task.events.push(envelope);
    trimEvents(task, maxEvents);
    task.snapshot = reduceTaskSnapshot(task.snapshot, envelope);
    task.updatedAt = envelope.timestamp;
    if (envelope.stage && envelope.type === 'stage.started') task.currentStage = envelope.stage;
    updateProgress(task, envelope);
    for (const listener of task.subscribers) listener(envelope);
    return envelope;
  }

  function subscribe(id, listener) {
    const task = requireTask(id);
    task.subscribers.add(listener);
    return () => task.subscribers.delete(listener);
  }

  function eventsAfter(id, lastEventId) {
    const task = requireTask(id);
    const sequence = parseSequence(lastEventId);
    return task.events.filter((event) => event.sequence > sequence);
  }

  function markRunning(id) {
    const task = requireTask(id);
    task.status = 'running'; task.startedAt = new Date().toISOString(); task.updatedAt = task.startedAt;
    appendEvent(id, { type: 'task.started', payload: { status: 'running' } });
  }

  function markCompleted(id, result) {
    const task = requireTask(id);
    task.status = 'completed'; task.completedAt = new Date().toISOString(); task.updatedAt = task.completedAt;
    task.report = result.report; task.reportId = result.report?.id; task.reportPaths = result.paths;
    task.snapshot.inferenceSteps = Object.fromEntries((result.report?.inferenceSteps || []).map((step) => [step.stepId, step]));
    task.snapshot.compliance = result.report?.compliance || null;
    appendEvent(id, { type: 'task.completed', reportId: task.reportId, payload: {
      status: 'completed', reportId: task.reportId, truthScore: result.report?.truthScore,
      verdict: result.report?.overallVerdict, degradationStatus: result.report?.degradationStatus,
      reliabilityStatus: result.report?.reliabilityStatus, compliance: result.report?.compliance,
    } });
  }

  function markFailed(id, error) {
    const task = requireTask(id);
    task.status = 'failed'; task.completedAt = new Date().toISOString(); task.updatedAt = task.completedAt;
    task.error = { code: error.code || 'verification_failed', message: error.message, stage: error.stageName };
    appendEvent(id, { type: 'task.failed', stage: error.stageName, payload: task.error });
  }

  function listRecent(limit = 50) {
    return [...tasks.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  }

  function cleanup(now = Date.now()) {
    for (const [id, task] of tasks) {
      if (['completed', 'failed', 'interrupted'].includes(task.status) && now - Date.parse(task.updatedAt) > ttlMs) tasks.delete(id);
    }
  }

  return { create, get, appendEvent, subscribe, eventsAfter, markRunning, markCompleted, markFailed, listRecent, cleanup };

  function requireTask(id) {
    const task = tasks.get(id);
    if (!task) { const error = new Error('Verification task not found.'); error.code = 'task_not_found'; error.statusCode = 404; throw error; }
    return task;
  }
}

export function serializeTask(task) {
  return {
    taskId: task.id, status: task.status, language: task.input?.language || 'zh', budgetMode: task.input?.budgetMode || 'medium', currentStage: task.currentStage, createdAt: task.createdAt,
    startedAt: task.startedAt, updatedAt: task.updatedAt, completedAt: task.completedAt, reportId: task.reportId,
    error: task.error, progress: task.progress, snapshot: task.snapshot,
    lastEventId: task.events.at(-1)?.id || null,
  };
}

function createTaskId() {
  return `verify_${Date.now().toString(36)}_${randomBytes(5).toString('hex')}`;
}

function parseSequence(id) {
  const match = String(id || '').match(/(\d+)$/);
  return match ? Number(match[1]) : 0;
}

function trimEvents(task, maxEvents) {
  if (task.events.length <= maxEvents) return;
  let excess = task.events.length - maxEvents;
  task.events = task.events.filter((event) => {
    if (excess > 0 && !CRITICAL_EVENT_TYPES.has(event.type)) { excess -= 1; return false; }
    return true;
  });
  if (task.events.length > maxEvents) task.events.splice(0, task.events.length - maxEvents);
}

function isLateEvent(task, event) {
  if (task.status === 'completed') return event.type !== 'task.completed';
  if (task.status === 'failed') return event.type !== 'task.failed';
  if (task.status === 'interrupted') return true;
  return false;
}

function updateProgress(task, event) {
  const p = task.progress;
  if (event.type === 'claim.extracted') p.claimsTotal = Math.max(p.claimsTotal, Number(event.payload.total || Object.keys(task.snapshot.claims).length));
  if (event.type === 'claim.completed') p.claimsCompleted += 1;
  if (event.type === 'evidence.added') p.evidenceCount = Object.keys(task.snapshot.evidences).length;
  if (event.type === 'challenge.admitted') p.indictmentCount = Object.keys(task.snapshot.indictments).length;
  if (event.type.endsWith('_rejected') || event.type === 'challenge.self_vetoed' || event.type === 'challenge.gave_up') p.rejectionCount = task.snapshot.rejections.length;
  if (event.type === 'model.call_started') p.modelCallCount += 1;
}
