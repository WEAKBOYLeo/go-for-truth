const SENSITIVE_KEY = /(api[-_]?key|authorization|password|secret|token|prompt|models?secret|databasepath|dbpath)/i;

export function createEventSink({ taskId, reportId, onEvent, now = () => new Date() } = {}) {
  let sequence = 0;
  return {
    async emit(event = {}) {
      if (!onEvent) return null;
      sequence += 1;
      const safe = sanitizeEvent(event);
      const envelope = {
        id: `evt_${String(sequence).padStart(6, '0')}`,
        sequence,
        taskId: taskId || safe.taskId,
        reportId: safe.reportId || reportId,
        type: safe.type || 'task.warning',
        timestamp: safe.timestamp || now().toISOString(),
        ...(safe.stage ? { stage: safe.stage } : {}),
        ...(safe.claimId ? { claimId: safe.claimId } : {}),
        ...(safe.model ? { model: safe.model } : {}),
        payload: safe.payload || {},
      };
      await onEvent(envelope);
      return envelope;
    },
  };
}

export function createNoopEventSink() {
  return { emit: async () => null };
}

export function sanitizeEvent(value) {
  return sanitizeValue(value, 0);
}

function sanitizeValue(value, depth) {
  if (depth > 8) return '[truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return value.length > 4000 ? `${value.slice(0, 4000)}…` : value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => sanitizeValue(item, depth + 1));
  const output = {};
  for (const [key, item] of Object.entries(value)) {
    if (SENSITIVE_KEY.test(key)) continue;
    output[key] = sanitizeValue(item, depth + 1);
  }
  return output;
}
