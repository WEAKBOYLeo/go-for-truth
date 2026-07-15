async function requestJson(url, options) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.message || `HTTP ${response.status}`), { status: response.status, code: data.error, data });
  return data;
}

export const api = {
  health: () => requestJson('/health'),
  reports: () => requestJson('/reports'),
  createTask: (input, budgetMode = 'medium', language = 'zh') => requestJson('/api/verifications', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...input, budgetMode, language }) }),
  snapshot: (taskId) => requestJson(`/api/verifications/${encodeURIComponent(taskId)}`),
  report: (taskId) => requestJson(`/api/verifications/${encodeURIComponent(taskId)}/report`),
  reportById: (reportId) => requestJson(`/reports/${encodeURIComponent(reportId)}`),
  events(taskId, afterId) {
    const query = afterId ? `?after=${encodeURIComponent(afterId)}` : '';
    return new EventSource(`/api/verifications/${encodeURIComponent(taskId)}/events${query}`);
  },
};
