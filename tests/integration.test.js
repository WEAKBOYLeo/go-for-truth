import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verify } from '../src/index.js';

test('mock verification generates complete report files', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'gta-v1-'));
  process.env.GTA_REPORTS_DIR = 'reports';
  const { report, paths } = await verify({
    text: '某项目昨天被黑客攻击，损失 5000 万美元，团队试图隐瞒消息。',
    mock: true,
  }, { cwd, mock: true });

  assert.equal(report.claims.length >= 1, true);
  assert.equal(report.claims[0].evidenceRoom.evidences.length >= 3, true);
  assert.equal(report.claims[0].challengeLedger.challenges.length, 0);
  assert.equal(report.claims[0].challengeLedger.rebuttals.length, 0);
  assert.equal(report.claims[0].convergenceTrace.rounds[0].stopReason, 'legacy_prechallenge_disabled');
  assert.equal(report.claims[0].convergenceTraceV3.rounds.length >= 3, true);
  assert.equal(report.claims[0].indictmentRoom.metaVerdicts.length >= 3, true);
  assert.equal(typeof report.truthScore, 'number');
  assert.ok(report.audit.reportHash);
  assert.equal(existsSync(paths.json), true);
  assert.equal(existsSync(paths.markdown), true);
  assert.equal(existsSync(paths.html), true);

  await rm(cwd, { recursive: true, force: true });
});
