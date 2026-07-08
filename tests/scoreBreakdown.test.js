import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEvidenceQualityProfile, enrichEvidenceQuality } from '../src/evidence/evidenceQuality.js';
import { scoreClaim } from '../src/scoring/truthScore.js';

test('scoreClaim returns v1-refine score breakdown', () => {
  const evidences = [
    enrichEvidenceQuality({ id: 'ev_001', sourceType: 'official', sourceTier: 'primary', relation: 'supports', relationScore: 0.8, qualityScore: 0.9, domain: 'official.example', url: 'https://official.example/a' }),
  ];
  const evidenceRoom = { evidences, evidenceQualityProfile: buildEvidenceQualityProfile(evidences) };
  const challengeLedger = { challenges: [], suspiciousPoints: [] };
  const score = scoreClaim({ id: 'claim_001', text: 'test claim' }, evidenceRoom, challengeLedger, { checkability: 0.8, ambiguityWarnings: [] });
  assert.equal(typeof score.priorSupportScore, 'number');
  assert.ok(score.scoreBreakdown.components.evidenceSupport);
  assert.equal(Array.isArray(score.riskContributions), true);
});
