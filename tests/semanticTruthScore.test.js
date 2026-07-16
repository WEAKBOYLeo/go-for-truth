import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verify } from '../src/index.js';
import { buildSemanticTruthScoreLedger } from '../src/scoring/semanticTruthScore.js';
import { scoreClaim } from '../src/scoring/truthScore.js';
import { runFinalAggregationV3 } from '../src/v3/finalAggregation.js';
import { buildEventEvidenceIndexFromClaimReports } from '../src/evidence/eventEvidenceIndex.js';

async function runMockVerification(text) {
  const cwd = await mkdtemp(join(tmpdir(), 'gta-semantic-score-'));
  try {
    process.env.GTA_REPORTS_DIR = 'reports';
    const { report } = await verify({ text, mock: true }, { cwd, mock: true, stageLogLevel: 'silent' });
    return report;
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

function assertLedger(claim) {
  assert.equal(claim.semanticTruthScore.semanticAvailable, true);
  assert.ok(['complete', 'partial', 'evidence_insufficient', 'unverifiable', 'degraded'].includes(claim.semanticTruthScore.ledgerStatus));
  assert.ok(['evidence_derived', 'calibration_template', 'calibration_assisted', 'unavailable'].includes(claim.semanticTruthScore.canonicalSource));
  assert.equal(Array.isArray(claim.semanticTruthScore.claimedSlots), true);
  assert.equal(Array.isArray(claim.semanticTruthScore.canonicalSlots), true);
  assert.equal(Array.isArray(claim.semanticTruthScore.alignedSlots), true);
  assert.equal(claim.semanticTruthScore.alignedSlots.length > 0, true);
}

test('Truth Score v4 scores Beijing Olympics as highly supported with ledger fields', async () => {
  const report = await runMockVerification('2008 年奥运会在北京举办。');
  const claim = report.claims[0];

  assert.equal(report.finalAggregation.truthScoreCalculation.version, 'truth_score_v4_semantic_fact_accuracy_ledger');
  assertLedger(claim);
  assert.equal(claim.semanticTruthScore.ledgerStatus, 'complete');
  assert.equal(claim.semanticTruthScore.canonicalSource, 'calibration_template');
  assert.equal(report.truthScore >= 95 && report.truthScore <= 100, true);
  assert.equal(report.overallVerdict, 'supported');
  assert.equal(claim.slotBreakdown.some((slot) => slot.slotType === 'location' && slot.relation === 'exact_match'), true);
  assert.equal(report.inferenceReport.truthScoreCalculation.topCorrectSlots.length >= 3, true);
});

test('Truth Score v4 caps wrong core location for London Olympics', async () => {
  const report = await runMockVerification('2008 年奥运会在伦敦举办。');
  const claim = report.claims[0];
  const locationSlot = claim.slotBreakdown.find((slot) => slot.slotType === 'location');

  assertLedger(claim);
  assert.equal(report.truthScore >= 0 && report.truthScore <= 25, true);
  assert.equal(report.overallVerdict, 'refuted');
  assert.equal(locationSlot.relation, 'wrong_value');
  assert.equal(claim.semanticTruthScore.capsApplied.some((cap) => cap.slotType === 'location' && cap.cap === 25), true);
  assert.equal(report.inferenceReport.truthScoreCalculation.topIncorrectSlots.some((slot) => slot.slotType === 'location'), true);
});

test('Truth Score v4 marks 2026 World Cup in the US as partially correct and incomplete', async () => {
  const report = await runMockVerification('2026 年世界杯在美国举办。');
  const claim = report.claims[0];

  assertLedger(claim);
  assert.equal(report.truthScore >= 60 && report.truthScore <= 75, true);
  assert.equal(report.overallVerdict, 'partially_correct');
  assert.equal(claim.slotBreakdown.some((slot) => slot.slotType === 'location' && slot.relation === 'partial_subset'), true);
  assert.equal(claim.slotBreakdown.some((slot) => slot.slotType === 'scope' && slot.relation === 'incomplete_scope'), true);
  assert.equal(report.inferenceReport.truthScoreCalculation.topIncompleteSlots.length >= 2, true);
});

test('Truth Score v4 rewards full 2026 World Cup co-host scope and is deterministic', async () => {
  const text = '2026 年世界杯由美国、加拿大和墨西哥共同举办。';
  const first = await runMockVerification(text);
  const second = await runMockVerification(text);

  assertLedger(first.claims[0]);
  assert.equal(first.truthScore >= 95 && first.truthScore <= 100, true);
  assert.equal(first.overallVerdict, 'supported');
  assert.equal(first.truthScore, second.truthScore);
  assert.deepEqual(
    first.claims[0].slotBreakdown.map((slot) => [slot.slotType, slot.relation, slot.matchScore, slot.weight]),
    second.claims[0].slotBreakdown.map((slot) => [slot.slotType, slot.relation, slot.matchScore, slot.weight]),
  );
});

test('Truth Score v4 derives a Chinese personnel list from NASA evidence', () => {
  const ledger = buildSemanticTruthScoreLedger({
    claim: { id: 'claim_apollo_11', text: '阿波罗11号宇航员为尼尔·阿姆斯特朗、巴兹·奥尔德林和迈克尔·柯林斯。' },
    evidenceRoom: {
      evidences: [{
        id: 'ev_nasa_001',
        title: '美宇航局纪念登月40年阿波罗11号宇航员再相逢',
        snippet: '40年前阿波罗11号登月飞船上的3位宇航员：尼尔·阿姆斯特朗、巴兹·奥尔德林、迈克尔·柯林斯。',
        relation: 'supports',
      }],
      evidenceQualityProfile: { supportCount: 1, primarySourceCount: 1, independentDomainCount: 1, averageRelevanceScore: 0.9 },
    },
    challengeLedger: { challenges: [] },
    claimQuality: { checkability: 1, ambiguityWarnings: [] },
    modelConsensus: { agreementLevel: 'high', consensusScore: 92 },
    fallbackScore: 92,
  });

  const members = ledger.alignedSlots.find((slot) => slot.slotType === 'members');
  assert.equal(ledger.canonicalSource, 'evidence_derived');
  assert.equal(ledger.ledgerStatus, 'partial');
  assert.deepEqual(ledger.canonicalFact.members, ['尼尔·阿姆斯特朗', '巴兹·奥尔德林', '迈克尔·柯林斯']);
  assert.equal(members.relation, 'exact_match');
  assert.equal(ledger.claimScore >= 85, true);
  assert.equal(ledger.verdict, 'supported');
});

test('Truth Score v4 builds an evidence-derived ledger for a non-template fact', async () => {
  const report = await runMockVerification('珠穆朗玛峰是世界上海拔最高的山峰。');
  const claim = report.claims[0];

  assertLedger(claim);
  assert.equal(claim.semanticTruthScore.canonicalSource, 'evidence_derived');
  assert.equal(['complete', 'partial'].includes(claim.semanticTruthScore.ledgerStatus), true);
  assert.equal(report.truthScore >= 85, true);
  assert.equal(report.overallVerdict, 'supported');
  assert.equal(claim.slotBreakdown.some((slot) => slot.slotType === 'subject' && slot.relation === 'exact_match'), true);
  assert.equal(claim.slotBreakdown.some((slot) => slot.slotType === 'scope' && slot.relation === 'exact_match'), true);
});

test('Truth Score falls back to evidence and final models when canonical extraction is unavailable', async () => {
  const claim = { id: 'claim_001', text: '辽宁橡皮艇事故导致多人死亡', importance: 'high' };
  const evidenceRoom = {
    evidences: [
      {
        id: 'ev_001',
        title: '辽宁兴城发生橡皮艇闪爆事故致7人死亡1人失联',
        url: 'https://example.com/people-kayak',
        domain: 'example.com',
        snippet: '辽宁兴城市一载有13人的橡皮艇发生闪爆，目前共造成7人死亡。',
        relation: 'supports',
        relationScore: 0.95,
        relevanceScore: 0.97,
        relevanceGate: 'model_selected',
        qualityScore: 1,
        sourceType: 'authority_media',
      },
      {
        id: 'ev_002',
        title: '辽宁兴城一橡皮艇发生闪爆 致7人死亡1人失联',
        url: 'https://news.example.org/kayak',
        domain: 'news.example.org',
        snippet: '辽宁兴城市橡皮艇闪爆事故造成7人死亡、1人失联。',
        relation: 'supports',
        relationScore: 0.95,
        relevanceScore: 0.97,
        relevanceGate: 'model_selected',
        qualityScore: 1,
        sourceType: 'authority_media',
      },
      {
        id: 'ev_003',
        title: '辽宁一橡皮艇闪爆致7死1失联',
        url: 'https://local.example.net/kayak',
        domain: 'local.example.net',
        snippet: '事故共造成7人死亡、1人失联。',
        relation: 'supports',
        relationScore: 0.92,
        relevanceScore: 0.95,
        relevanceGate: 'model_selected',
        qualityScore: 0.55,
      },
    ],
    evidenceQualityProfile: {
      evidenceCount: 3,
      supportCount: 3,
      refuteCount: 0,
      contextCount: 0,
      primarySourceCount: 0,
      independentDomainCount: 3,
      averageQualityScore: 0.85,
      averageRelevanceScore: 0.96,
      conflictLevel: 0,
    },
  };
  const challengeLedger = { suspiciousPoints: [], challenges: [] };
  const claimQuality = { checkability: 0.76, ambiguityWarnings: ['time_scope_is_not_explicit'] };
  const modelConsensus = { agreementLevel: 'high', consensusScore: 95, verifierResults: [] };
  const score = scoreClaim(claim, evidenceRoom, challengeLedger, claimQuality, modelConsensus);

  assert.equal(score.semanticTruthScore.ledgerStatus, 'evidence_insufficient');
  assert.equal(score.semanticTruthScore.semanticAvailable, false);
  assert.equal(score.priorSupportScore >= 85, true);

  const claimReport = {
    claim,
    claimQuality,
    evidenceRoom,
    challengeLedger,
    modelConsensus,
    priorSupportScore: score.priorSupportScore,
    priorSupportVerdict: score.priorSupportVerdict,
    semanticTruthScore: score.semanticTruthScore,
    verdictModifiers: score.verdictModifiers,
  };
  const eventEvidenceIndex = buildEventEvidenceIndexFromClaimReports([claimReport]);
  const finalScores = [92, 88, 95];
  const traces = [];
  const modelProvider = {
    async completeJson({ model }) {
      const finalScore = finalScores.shift();
      return {
        json: { confidenceScore: finalScore, finalScore, summaryReasonClaim: '证据支持该事实。' },
        trace: { provider: 'gonka', model, requestId: `req-${finalScore}`, stepId: `step-${finalScore}` },
      };
    },
  };
  const finalAggregation = await runFinalAggregationV3({
    claimReports: [claimReport],
    indictmentEntries: [],
    participants: [
      { label: 'judge_a', model: 'model-a', realIdentity: true },
      { label: 'judge_b', model: 'model-b', realIdentity: true },
      { label: 'judge_c_simulated', model: 'model-a', realIdentity: false },
    ],
    modelProvider,
    traces,
    config: { outputLanguage: 'zh', v3: { finalDisputedGap: 30, finalLowAgreementGap: 18 } },
    eventEvidenceIndex,
  });

  assert.deepEqual(finalAggregation.modelVerdicts.map((item) => item.finalScore), [92, 88, 95]);
  assert.equal(finalAggregation.truthScoreCalculation.modelWeight, 0.25);
  assert.equal(finalAggregation.finalTruthScore >= 85, true);
  assert.equal(finalAggregation.finalVerdict, 'supported');
});
