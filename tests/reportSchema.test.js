import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verify } from '../src/index.js';

test('verification report exposes v3 schema fields', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'gta-v3-'));
  process.env.GTA_REPORTS_DIR = 'reports';
  const { report, paths } = await verify({ text: '某项目损失 5000 万美元。', mock: true }, { cwd, mock: true });

  assert.equal(report.schemaVersion, 'v3');
  assert.ok(report.degradationStatus);
  assert.equal(report.degradationStatus.overallMode, 'mock');
  assert.ok(report.gonkaNetwork);
  assert.ok(report.globalEvidenceSummary);
  assert.ok(report.convergenceSummary);
  assert.ok(report.claims[0].queryPlan);
  assert.ok(report.claims[0].evidenceQualityProfile);
  assert.ok(report.claims[0].scoreBreakdown);
  assert.ok(report.claims[0].convergenceTrace);
  assert.ok(report.claims[0].modelConsensus);
  assert.ok(report.eventIndictmentRoom);
  assert.equal(Array.isArray(report.eventIndictmentRoom.entries), true);
  assert.equal(Array.isArray(report.eventIndictmentRoom.rejections), true);
  assert.ok(report.eventIndictmentRoom.roomHash);
  assert.ok(report.finalAggregation);
  assert.equal(typeof report.finalAggregation.finalTruthScore, 'number');
  assert.ok(report.finalAggregation.finalTruthBand);
  assert.ok(report.finalAggregation.indictmentRiskSummary);
  assert.ok(report.scoreSemantics);
  assert.equal(typeof report.claims[0].priorSupportScore, 'number');
  assert.equal(Object.hasOwn(report.claims[0], 'truthScore'), false);
  assert.equal(report.finalAggregation.modelVerdicts.length, 3);
  assert.ok(report.v3Protocol);
  assert.equal(report.v3Protocol.participants.length, 3);
  assert.ok(report.claims[0].indictmentRoom);
  assert.ok(report.claims[0].convergenceTraceV3);
  assert.equal(Array.isArray(report.audit.indictmentRoomHashes), true);
  assert.ok(report.audit.indictmentRoomHashes.length >= 1);
  assert.ok(report.audit.onChainAnchor);
  assert.equal(existsSync(paths.json), true);
  assert.equal(existsSync(paths.markdown), true);
  assert.equal(existsSync(paths.html), true);

  await rm(cwd, { recursive: true, force: true });
});
