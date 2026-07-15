import test from 'node:test';
import assert from 'node:assert/strict';
import { assessIndictmentSeverity } from '../src/v3/severity.js';

test('severity assessment applies strong-support coverage discount to admitted challenge', async () => {
  const entry = {
    id: 'ind_001', claimId: 'claim_001', challengerSelfScore: 84, jurorAvgScore: 82,
    supportCoverage: { requiredWeight: 0.9, addressedWeight: 0, coverageRatio: 0, unaddressedEvidenceIds: ['ev_001'] },
    falsificationStatus: 'unaddressed',
  };
  const provider = {
    async completeJson() {
      return {
        json: { severityScore: 90, confidenceScore: 90, reasonClaim: '高原始严重性' },
        trace: { stepId: 'step_1', requestId: 'req_1', model: 'model-a' },
      };
    },
  };

  await assessIndictmentSeverity({
    entries: [entry],
    claimReports: [{ claim: { id: 'claim_001', text: '示例事实' }, evidenceRoom: { evidences: [], roomHash: 'room' } }],
    participants: [{ label: 'judge_a', model: 'model-a' }],
    modelProvider: provider,
    traces: [], warnings: [], config: { v3: {} }, eventSink: { emit: async () => {} },
  });

  assert.equal(entry.rawChallengeSeverityScore, 90);
  assert.equal(entry.challengeSeverityScore, 32);
  assert.equal(entry.supportObligationAdjustment.severityMultiplier, 0.35);
  assert.equal(entry.riskImpactScore, 27);
});
