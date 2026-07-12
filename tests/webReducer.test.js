import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../public/js/state.js';
import { reconcileReport, reduceEvent } from '../public/js/reducer.js';

test('frontend reducer is idempotent and final report is authoritative', () => {
  const state = createInitialState();
  const evidenceEvent = { id: 'evt_000001', type: 'evidence.added', claimId: 'claim_001', payload: { evidence: { id: 'ev_001', claimId: 'claim_001', title: '实时标题' } } };
  reduceEvent(state, evidenceEvent);
  reduceEvent(state, evidenceEvent);
  assert.equal(Object.keys(state.evidences).length, 1);
  assert.equal(state.activities.length, 1);

  reduceEvent(state, { id: 'evt_000002', type: 'jury.verdict', claimId: 'claim_001', model: { label: 'judge_b' }, payload: { round: 0, confidenceScore: 71 } });
  reduceEvent(state, { id: 'evt_000003', type: 'jury.verdict', claimId: 'claim_001', model: { label: 'judge_c' }, payload: { round: 0, confidenceScore: 79 } });
  assert.equal(state.challengeRounds['claim_001:0'].jurors.length, 2);

  reconcileReport(state, {
    truthScore: 88, overallVerdict: 'supported', degradationStatus: {}, reliabilityStatus: { level: 'full' },
    finalAggregation: { verificationConfidence: 0.92, agreementLevel: 'high', modelVerdicts: [] },
    claims: [{ claim: { id: 'claim_001', text: '最终 Claim' }, evidenceRoom: { evidences: [{ id: 'ev_001', claimId: 'claim_001', title: '最终标题' }] } }],
    eventIndictmentRoom: { entries: [], rejections: [] },
  });
  assert.equal(state.finalResult.truthScore, 88);
  assert.equal(state.evidences['claim_001:ev_001'].title, '最终标题');
});
