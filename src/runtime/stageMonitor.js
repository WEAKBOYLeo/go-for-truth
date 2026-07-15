export class StageTimeoutError extends Error {
  constructor(stageName, timeoutMs) {
    super(`Stage timed out after ${timeoutMs}ms: ${stageName}`);
    this.name = 'StageTimeoutError';
    this.code = 'stage_timeout';
    this.stageName = stageName;
    this.timeoutMs = timeoutMs;
  }
}

export function createStageMonitor({ budget, logLevel = 'summary', warnings = [], eventSink, context = {} } = {}) {
  const events = [];
  const shouldLog = logLevel !== 'silent';
  const monitorStartedAt = Date.now();
  const totalTimeoutMs = budget?.stageTimeoutMs?.total;

  async function runStage(stageName, metadata, fn, options = {}) {
    const configuredTimeoutMs = options.timeoutMs ?? budget?.stageTimeoutMs?.[stageName];
    const remainingTotalMs = totalTimeoutMs ? Math.max(0, totalTimeoutMs - (Date.now() - monitorStartedAt)) : undefined;
    if (remainingTotalMs === 0) throw new StageTimeoutError('total', totalTimeoutMs);
    const timeoutMs = remainingTotalMs === undefined
      ? configuredTimeoutMs
      : configuredTimeoutMs
        ? Math.min(configuredTimeoutMs, remainingTotalMs)
        : remainingTotalMs;
    const startedAt = new Date();
    const event = {
      stage: stageName,
      status: 'running',
      startedAt: startedAt.toISOString(),
      metadata: sanitizeMetadata(metadata),
      timeoutMs,
    };
    events.push(event);
    await eventSink?.emit({ type: 'stage.started', stage: stageName, payload: { metadata: event.metadata, timeoutMs } });
    if (shouldLog && logLevel === 'verbose') logLine('start', event, context);

    let timer;
    const started = Date.now();
    try {
      const work = Promise.resolve().then(fn);
      const result = timeoutMs ? await Promise.race([
        work,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new StageTimeoutError(stageName, timeoutMs)), timeoutMs);
        }),
      ]) : await work;
      event.status = 'ok';
      event.durationMs = Date.now() - started;
      event.finishedAt = new Date().toISOString();
      if (shouldLog && ['verbose', 'summary'].includes(logLevel)) logLine('ok', event, context);
      await eventSink?.emit({ type: 'stage.completed', stage: stageName, payload: { metadata: event.metadata, durationMs: event.durationMs } });
      return result;
    } catch (error) {
      event.status = error instanceof StageTimeoutError ? 'timeout' : 'error';
      event.durationMs = Date.now() - started;
      event.finishedAt = new Date().toISOString();
      event.error = error.message;
      warnings?.push(`${stageName} ${event.status}: ${error.message}`);
      if (shouldLog) logLine(event.status, event, context);
      await eventSink?.emit({
        type: error instanceof StageTimeoutError ? 'stage.timeout' : 'stage.failed',
        stage: stageName,
        payload: { metadata: event.metadata, durationMs: event.durationMs, error: { message: error.message, code: error.code } },
      });
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function summary() {
    return {
      budgetMode: budget?.mode || 'unknown',
      totalDurationMs: events.reduce((sum, event) => sum + Number(event.durationMs || 0), 0),
      timedOutStages: events.filter((event) => event.status === 'timeout').map((event) => event.stage),
      erroredStages: events.filter((event) => event.status === 'error').map((event) => event.stage),
      events,
    };
  }

  return { runStage, events, summary };
}

function logLine(prefix, event, context = {}) {
  const parts = [`[gta:${prefix}]`, event.stage];
  if (context.taskId) parts.push(`task=${context.taskId}`);
  if (event.durationMs !== undefined) parts.push(`${event.durationMs}ms`);
  if (event.timeoutMs) parts.push(`timeout=${event.timeoutMs}ms`);
  if (event.metadata) parts.push(JSON.stringify(event.metadata));
  if (event.error) parts.push(`error=${event.error}`);
  console.error(parts.join(' '));
}

function sanitizeMetadata(metadata) {
  if (!metadata) return undefined;
  return JSON.parse(JSON.stringify(metadata, (_key, value) => {
    if (typeof value === 'string' && value.length > 300) return `${value.slice(0, 300)}…`;
    return value;
  }));
}
