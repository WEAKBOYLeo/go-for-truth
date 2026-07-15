import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.js';

async function withServer(options, callback) {
  const server = createApp(options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try { return await callback(baseUrl); } finally { await new Promise((resolve) => server.close(resolve)); }
}

const fakeVerify = async (_input, options) => {
  await options.onEvent({ type: 'claim.extracted', claimId: 'claim_001', payload: { claim: { id: 'claim_001', text: '测试事实声明' }, total: 1 } });
  await options.onEvent({ type: 'evidence.added', claimId: 'claim_001', payload: { evidence: { id: 'ev_001', claimId: 'claim_001', title: '来源', url: 'https://example.com', relation: 'supports' } } });
  const report = {
    id: '20260712T000000Z_webtest', schemaVersion: 'v4', createdAt: new Date().toISOString(), runMode: 'model_routing_debug', outputLanguage: _input.language,
    truthScore: 72, overallVerdict: 'mostly_supported', degradationStatus: { overallMode: 'model_routing_debug' },
    reliabilityStatus: { level: 'limited', reasons: ['debug'] }, finalAggregation: { verificationConfidence: 0.8, agreementLevel: 'high', modelVerdicts: [] },
    input: _input, claims: [], eventEvidenceIndex: { evidences: [] }, eventIndictmentRoom: { entries: [], rejections: [] }, audit: {},
  };
  return { report, paths: { json: 'x.json', markdown: 'x.md', html: 'x.html' } };
};

test('web API creates async tasks, serves snapshot/SSE/report, and static assets', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'gta-web-api-'));
  await withServer({ cwd: process.cwd(), verifyRunner: fakeVerify }, async (baseUrl) => {
    const index = await fetch(`${baseUrl}/`);
    assert.equal(index.status, 200);
    assert.match(await index.text(), /Gonka Truth Agent/);

    const invalid = await fetch(`${baseUrl}/api/verifications`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: '短' }) });
    assert.equal(invalid.status, 400);

    const invalidLanguage = await fetch(`${baseUrl}/api/verifications`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'This statement is long enough to verify.', language: 'fr' }) });
    assert.equal(invalidLanguage.status, 400);

    const invalidBudget = await fetch(`${baseUrl}/api/verifications`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'This statement is long enough to verify.', budgetMode: 'unbounded' }) });
    assert.equal(invalidBudget.status, 400);

    const createdResponse = await fetch(`${baseUrl}/api/verifications`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'This statement is long enough for asynchronous fact verification.', budgetMode: 'fast', language: 'en' }) });
    assert.equal(createdResponse.status, 202);
    const created = await createdResponse.json();
    assert.match(created.taskId, /^verify_/);
    assert.equal(created.language, 'en');
    assert.equal(created.budgetMode, 'fast');

    let snapshot;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      snapshot = await (await fetch(`${baseUrl}${created.snapshotUrl}`)).json();
      if (snapshot.status === 'completed') break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(snapshot.status, 'completed');
    assert.equal(snapshot.language, 'en');
    assert.equal(snapshot.budgetMode, 'fast');
    assert.equal(snapshot.progress.evidenceCount, 1);

    const reportResponse = await fetch(`${baseUrl}${created.reportUrl}`);
    assert.equal(reportResponse.status, 200);
    const report = await reportResponse.json();
    assert.equal(report.truthScore, 72);
    assert.equal(report.outputLanguage, 'en');

    const urlCreatedResponse = await fetch(`${baseUrl}/api/verifications`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ inputType: 'url', url: 'https://example.com/article', budgetMode: 'forever', language: 'zh' }) });
    assert.equal(urlCreatedResponse.status, 202);
    const urlCreated = await urlCreatedResponse.json();
    assert.equal(urlCreated.budgetMode, 'forever');
    let urlSnapshot;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      urlSnapshot = await (await fetch(`${baseUrl}${urlCreated.snapshotUrl}`)).json();
      if (urlSnapshot.status === 'completed') break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const urlReport = await (await fetch(`${baseUrl}${urlCreated.reportUrl}`)).json();
    assert.equal(urlReport.input.inputType, 'url');
    assert.equal(urlReport.input.url, 'https://example.com/article');

    const eventsResponse = await fetch(`${baseUrl}${created.eventsUrl}?after=evt_000001`);
    assert.equal(eventsResponse.status, 200);
    const eventsText = await eventsResponse.text();
    assert.match(eventsText, /event: claim\.extracted/);
    assert.match(eventsText, /event: task\.completed/);
  });
  await rm(cwd, { recursive: true, force: true });
});
