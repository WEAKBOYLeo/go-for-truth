export async function fetchWithTimeout(url, options = {}) {
  const timeoutMs = normalizeTimeout(options.timeoutMs ?? options.timeout ?? 30_000);
  const externalSignal = options.signal;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const { timeoutMs: _timeoutMs, timeout: _timeout, signal: _signal, ...fetchOptions } = options;
    return await fetch(url, { ...fetchOptions, signal: controller.signal });
  } catch (error) {
    if (error?.name === 'AbortError') {
      error.timeoutMs = timeoutMs;
      error.errorType = 'timeout';
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
  }
}

function normalizeTimeout(value) {
  const timeout = Number(value);
  return Number.isFinite(timeout) && timeout > 0 ? Math.round(timeout) : 30_000;
}

export function classifyFetchError(error) {
  if (error?.name === 'AbortError' || error?.errorType === 'timeout') return 'timeout';
  if (/timeout|aborted/i.test(error?.message || '')) return 'timeout';
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|network|fetch failed/i.test(error?.message || '')) return 'network';
  if (/HTTP|status|request failed/i.test(error?.message || '')) return 'http';
  return 'unknown';
}
