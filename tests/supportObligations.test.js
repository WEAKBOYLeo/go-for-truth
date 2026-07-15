import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySupportObligationPenalty,
  buildStrongSupportObligations,
  evaluateSupportCoverage,
} from '../src/evidence/supportObligations.js';

const claim = { id: 'claim_001', text: '示例事实', invariantSlots: { entity: 'Example', location: 'Island' } };
const supporting = [
  {
    id: 'ev_001', clusterId: 'cluster_001', relation: 'supports', qualityScore: 0.95,
    relevanceScore: 0.9, relationScore: 0.9, freshnessScore: 0.8,
    extraction: { status: 'success' }, duplicateOf: undefined,
  },
  {
    id: 'ev_002', clusterId: 'cluster_001', relation: 'supports', qualityScore: 0.9,
    relevanceScore: 0.88, relationScore: 0.86, freshnessScore: 0.8,
    extraction: { status: 'success' }, duplicateOf: 'ev_001',
  },
];

test('strong support obligations are clustered and ignore duplicate mirrors', () => {
  const obligations = buildStrongSupportObligations(claim, supporting, 0.7);
  assert.equal(obligations.length, 1);
  assert.deepEqual(obligations[0].evidenceIds, ['ev_001']);
  assert.ok(obligations[0].supportStrength >= 0.7);
  assert.deepEqual(obligations[0].supportedSlots.sort(), ['entity', 'location']);
});

test('unaddressed strong support sharply discounts challenge severity', () => {
  const obligations = buildStrongSupportObligations(claim, supporting, 0.7);
  const coverage = evaluateSupportCoverage({ targetEvidenceIds: [], falsificationStatus: 'unaddressed' }, obligations);
  const adjusted = applySupportObligationPenalty({ rawSeverity: 90, rawValidity: 82, coverage, falsificationStatus: 'unaddressed' });
  assert.equal(coverage.coverageRatio, 0);
  assert.equal(adjusted.adjustedSeverity, 32);
  assert.equal(adjusted.severityMultiplier, 0.35);
});

test('successful attack on strong support avoids severity discount', () => {
  const obligations = buildStrongSupportObligations(claim, supporting, 0.7);
  const coverage = evaluateSupportCoverage({ targetEvidenceIds: ['ev_001'], falsificationStatus: 'weakened' }, obligations);
  const adjusted = applySupportObligationPenalty({ rawSeverity: 90, rawValidity: 82, coverage, falsificationStatus: 'weakened' });
  assert.equal(coverage.coverageRatio, 1);
  assert.equal(adjusted.adjustedSeverity, 90);
  assert.equal(adjusted.adjustedValidity, 82);
});

test('surviving strong support caps challenge validity', () => {
  const obligations = buildStrongSupportObligations(claim, supporting, 0.7);
  const coverage = evaluateSupportCoverage({ targetEvidenceIds: ['ev_001'], falsificationStatus: 'survives' }, obligations);
  const adjusted = applySupportObligationPenalty({ rawSeverity: 90, rawValidity: 82, coverage, falsificationStatus: 'survives' });
  assert.equal(adjusted.adjustedValidity, 45);
});
