import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verify } from '../src/index.js';

test('verification report exposes v1-refine schema fields', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'gta-v1-refine-'));
  process.env.GTA_REPORTS_DIR = 'reports';
  const { report } = await verify({ text: '某项目损失 5000 万美元。', mock: true }, { cwd, mock: true });
  assert.equal(report.schemaVersion, 'v1-refine');
  assert.ok(report.globalEvidenceSummary);
  assert.ok(report.convergenceSummary);
  assert.ok(report.claims[0].queryPlan);
  assert.ok(report.claims[0].evidenceQualityProfile);
  assert.ok(report.claims[0].scoreBreakdown);
  assert.ok(report.claims[0].convergenceTrace);
  await rm(cwd, { recursive: true, force: true });
});
