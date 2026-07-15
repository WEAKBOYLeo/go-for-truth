import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createModelProvider } from '../src/gonka/gonkaClient.js';

async function withJsonServer(handler, callback) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { return await callback(`http://127.0.0.1:${server.address().port}/v1`); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

function config(baseUrl, competitionMode = false, gonkaOverrides = {}) {
  return {
    useMocks: false, modelProvider: 'gonka', competitionMode, modelRequestTimeoutMs: 2_000,
    gonka: { baseUrl, apiKey: 'test-key', defaultModel: 'test-model', modelClaim: 'test-model', maxRetries: 0, retryBaseMs: 1, ...gonkaOverrides },
  };
}

test('Gonka provider records header Request ID and independent JSON repair trace', async () => {
  let calls = 0;
  await withJsonServer((_request, response) => {
    calls += 1;
    response.writeHead(200, { 'content-type': 'application/json', 'x-request-id': calls === 1 ? 'req-primary' : 'req-repair' });
    response.end(JSON.stringify({ id: `resp-${calls}`, choices: [{ message: { content: calls === 1 ? 'not-json' : '{"claims":[]}' } }] }));
  }, async (baseUrl) => {
    const warnings = [];
    const provider = createModelProvider(config(baseUrl), warnings);
    const result = await provider.completeJson({ role: 'claim_extractor', stage: 'extract_claims', messages: [{ role: 'user', content: 'test' }] });
    assert.deepEqual(result.json, { claims: [] });
    assert.equal(result.traces.length, 2);
    assert.equal(result.traces[0].requestId, 'req-primary');
    assert.equal(result.traces[0].requestIdSource, 'response_header:x-request-id');
    assert.equal(result.traces[1].requestId, 'req-repair');
    assert.equal(result.traces[1].parentStepId, result.traces[0].stepId);
    assert.equal(result.traces[1].role, 'json_repair');
  });
});

test('Gonka provider retries rate limits and preserves failed request metadata', async () => {
  let calls = 0;
  await withJsonServer((_request, response) => {
    calls += 1;
    if (calls === 1) {
      response.writeHead(429, { 'content-type': 'application/json', 'x-request-id': 'req-rate-limited', 'retry-after': '0' });
      response.end(JSON.stringify({ error: { message: 'rate limit exceeded: too many concurrent requests' } }));
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'req-success' });
    response.end(JSON.stringify({ id: 'resp-success', choices: [{ message: { content: '{"ok":true}' } }] }));
  }, async (baseUrl) => {
    const provider = createModelProvider(config(baseUrl, true, { maxRetries: 1, retryBaseMs: 1 }), []);
    const result = await provider.completeJson({ role: 'verifier_a', stage: 'verifier_and_challenge', messages: [{ role: 'user', content: 'test' }] });
    assert.equal(calls, 2);
    assert.equal(result.json.ok, true);
    assert.equal(result.trace.requestId, 'req-success');
    assert.equal(result.trace.attemptCount, 2);
    assert.equal(result.trace.retryAttempts[0].httpStatus, 429);
    assert.equal(result.trace.retryAttempts[0].requestId, 'req-rate-limited');
  });
});

test('Gonka provider retries non-JSON upstream 5xx responses', async () => {
  let calls = 0;
  await withJsonServer((_request, response) => {
    calls += 1;
    if (calls === 1) {
      response.writeHead(502, { 'content-type': 'text/html', 'x-request-id': 'req-html-502' });
      response.end('<!doctype html><title>Bad gateway</title>');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'req-after-html' });
    response.end(JSON.stringify({ id: 'resp-after-html', choices: [{ message: { content: '{"ok":true}' } }] }));
  }, async (baseUrl) => {
    const provider = createModelProvider(config(baseUrl, true, { maxRetries: 1, retryBaseMs: 1 }), []);
    const result = await provider.completeJson({ role: 'verifier_a', stage: 'verifier_and_challenge', messages: [{ role: 'user', content: 'test' }] });
    assert.equal(calls, 2);
    assert.equal(result.json.ok, true);
    assert.equal(result.trace.attemptCount, 2);
    assert.equal(result.trace.retryAttempts[0].httpStatus, 502);
    assert.equal(result.trace.retryAttempts[0].requestId, 'req-html-502');
  });
});

test('Kimi K2.6 structured calls disable thinking and omit incompatible temperature', async () => {
  let requestBody;
  await withJsonServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    requestBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    response.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'req-kimi' });
    response.end(JSON.stringify({ id: 'resp-kimi', choices: [{ message: { content: '{"selected":[]}' } }] }));
  }, async (baseUrl) => {
    const provider = createModelProvider(config(baseUrl, false, { defaultModel: 'moonshotai/Kimi-K2.6', modelClaim: 'moonshotai/Kimi-K2.6' }), []);
    const result = await provider.completeJson({ role: 'information_screener', stage: 'information_screening', messages: [{ role: 'user', content: 'test' }] });
    assert.deepEqual(result.json, { selected: [] });
    assert.deepEqual(requestBody.thinking, { type: 'disabled' });
    assert.equal(requestBody.max_tokens, 8192);
    assert.deepEqual(requestBody.chat_template_kwargs, { thinking: false });
    assert.equal(Object.hasOwn(requestBody, 'temperature'), false);
  });
});

test('competition Gonka provider fails closed instead of returning mock JSON', async () => {
  await withJsonServer((_request, response) => {
    response.writeHead(502, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: { message: 'router unavailable' } }));
  }, async (baseUrl) => {
    const provider = createModelProvider(config(baseUrl, true), []);
    await assert.rejects(
      provider.completeJson({ role: 'claim_extractor', stage: 'extract_claims', messages: [{ role: 'user', content: 'test' }] }),
      (error) => error.code === 'gonka_model_call_failed' && error.stage === 'extract_claims',
    );
  });
});
