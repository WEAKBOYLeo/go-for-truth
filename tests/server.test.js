import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.js';

async function withServer(cwd, callback) {
  const server = createApp({ cwd });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    return await callback(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('server exposes health, verify, report detail, and report list endpoints', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'gta-server-'));
  process.env.GTA_REPORTS_DIR = 'reports';

  await withServer(cwd, async (baseUrl) => {
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).schemaVersion, 'v4');

    const invalidTextResponse = await fetch(`${baseUrl}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '短', mock: true }),
    });
    assert.equal(invalidTextResponse.status, 400);

    const invalidOptionsResponse = await fetch(`${baseUrl}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'This statement is long enough to verify.', budgetMode: 'unbounded', language: 'fr', mock: true }),
    });
    assert.equal(invalidOptionsResponse.status, 400);

    const verifyResponse = await fetch(`${baseUrl}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '某项目昨天被黑客攻击，损失 5000 万美元。', mock: true }),
    });
    assert.equal(verifyResponse.status, 200);
    const verified = await verifyResponse.json();
    assert.equal(verified.status, 'done');
    assert.equal(verified.schemaVersion, 'v4');
    assert.ok(verified.reportId);
    assert.ok(verified.paths.html);

    const reportResponse = await fetch(`${baseUrl}/reports/${verified.reportId}`);
    assert.equal(reportResponse.status, 200);
    const report = await reportResponse.json();
    assert.equal(report.id, verified.reportId);
    assert.ok(report.degradationStatus);

    const htmlResponse = await fetch(`${baseUrl}/reports/${verified.reportId}?format=html`);
    assert.equal(htmlResponse.status, 200);
    assert.match(await htmlResponse.text(), /Gonka Truth Agent V4 Verification Report/);

    const listResponse = await fetch(`${baseUrl}/reports`);
    assert.equal(listResponse.status, 200);
    const listed = await listResponse.json();
    assert.equal(listed.reports.length, 1);
    assert.equal(listed.reports[0].id, verified.reportId);
  });

  await rm(cwd, { recursive: true, force: true });
});
