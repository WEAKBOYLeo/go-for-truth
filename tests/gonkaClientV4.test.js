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

function config(baseUrl, competitionMode = false) {
  return {
    useMocks: false, modelProvider: 'gonka', competitionMode, modelRequestTimeoutMs: 2_000,
    gonka: { baseUrl, apiKey: 'test-key', defaultModel: 'test-model', modelClaim: 'test-model' },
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
