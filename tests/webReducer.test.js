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

test('frontend reducer preserves challenger identity when a round starts', () => {
  const state = createInitialState();
  reduceEvent(state, {
    id: 'evt_started_1',
    type: 'challenge.started',
    claimId: 'claim_001',
    model: { label: 'judge_a', modelId: 'model-a', role: 'challenger' },
    payload: { round: 0, cycle: 0 },
  });

  assert.equal(state.challengeRounds['claim_001:0'].challenger.label, 'judge_a');
  assert.equal(state.challengeRounds['claim_001:0'].status, 'challenging');
});

test('frontend reducer exposes challenge and jury results incrementally', () => {
  const state = createInitialState();
  reduceEvent(state, { id: 'evt_progress_1', type: 'challenge.started', claimId: 'claim_001', model: { label: 'judge_a' }, payload: { round: 0 } });
  assert.equal(state.challengeRounds['claim_001:0'].challengeText, undefined);

  reduceEvent(state, { id: 'evt_progress_2', type: 'challenge.proposed', claimId: 'claim_001', model: { label: 'judge_a' }, payload: { round: 0, challengeText: '增量质疑', challengerSelfScore: 80 } });
  assert.equal(state.challengeRounds['claim_001:0'].challengeText, '增量质疑');
  assert.equal(state.challengeRounds['claim_001:0'].jurors.length, 0);

  reduceEvent(state, { id: 'evt_progress_3', type: 'jury.started', claimId: 'claim_001', payload: { round: 0, jurors: [{ label: 'judge_b' }, { label: 'judge_c' }] } });
  reduceEvent(state, { id: 'evt_progress_4', type: 'jury.verdict', claimId: 'claim_001', model: { label: 'judge_b' }, payload: { round: 0, confidenceScore: 71, reasonClaim: '第一份辩护' } });
  assert.equal(state.challengeRounds['claim_001:0'].jurors[0].reasonClaim, '第一份辩护');
  assert.equal(state.challengeRounds['claim_001:0'].jurors[1].confidenceScore, undefined);

  reduceEvent(state, { id: 'evt_progress_5', type: 'jury.verdict', claimId: 'claim_001', model: { label: 'judge_c' }, payload: { round: 0, confidenceScore: 76, reasonClaim: '第二份辩护' } });
  assert.equal(state.challengeRounds['claim_001:0'].jurors[1].reasonClaim, '第二份辩护');
});

test('frontend reducer records an explicit challenger give-up outcome', () => {
  const state = createInitialState();
  reduceEvent(state, { id: 'evt_giveup_1', type: 'challenge.proposed', claimId: 'claim_001', model: { label: 'judge_a' }, payload: { round: 0, cycle: 0, giveUp: true, challengerSelfScore: 0, challengeText: '没有独立新质疑。' } });
  reduceEvent(state, { id: 'evt_giveup_2', type: 'challenge.gave_up', claimId: 'claim_001', model: { label: 'judge_a' }, payload: { round: 0, rejectionType: 'challenger_gave_up', challengeText: '没有独立新质疑。', reason: '现有罪证已覆盖。' } });

  assert.equal(state.challengeRounds['claim_001:0'].outcome, 'challenger_gave_up');
  assert.equal(state.rejections[0].rejectionType, 'challenger_gave_up');
});

test('frontend report reconciliation restores stable seats and challenge defense rounds', () => {
  const state = createInitialState();
  reconcileReport(state, {
    truthScore: 42,
    overallVerdict: 'likely_refuted',
    degradationStatus: {},
    reliabilityStatus: { level: 'full' },
    v3Protocol: {
      selfVetoThreshold: 58,
      juryAdmissionThreshold: 62,
      participants: [
        { label: 'judge_a', model: 'moonshotai/Kimi-K2.6', realIdentity: true },
        { label: 'judge_b', model: 'MiniMaxAI/MiniMax-M2.7', realIdentity: true },
        { label: 'judge_c_simulated', model: 'moonshotai/Kimi-K2.6', realIdentity: false },
      ],
    },
    finalAggregation: { verificationConfidence: 0.8, agreementLevel: 'high', modelVerdicts: [] },
    claims: [{
      claim: { id: 'claim_001', text: '待核验 Claim' },
      evidenceRoom: { evidences: [] },
      convergenceTraceV3: { rounds: [{ round: 0, challengerModel: 'judge_a', outcome: 'admitted', entryId: 'ind_001' }] },
      indictmentRoom: {
        entries: [{ id: 'ind_001', claimId: 'claim_001', round: 0, challengeText: '原子质疑', challengerSelfScore: 82, jurorScores: [76, 79] }],
        rejections: [],
        metaVerdicts: [
          { role: 'challenger', modelIdentity: 'judge_a', confidenceScore: 82, reasonClaim: '质疑依据', rawOutput: { challengeText: '原子质疑' }, requestId: 'req-a' },
          { role: 'juror', modelIdentity: 'judge_b', confidenceScore: 76, reasonClaim: '辩护意见 B', rawOutput: { isDuplicate: false }, requestId: 'req-b' },
          { role: 'juror', modelIdentity: 'judge_c_simulated', confidenceScore: 79, reasonClaim: '辩护意见 C', rawOutput: { isDuplicate: false }, requestId: 'req-c' },
        ],
      },
    }],
    eventIndictmentRoom: { entries: [], rejections: [] },
  });

  assert.deepEqual(state.participants.map((item) => item.model), ['moonshotai/Kimi-K2.6', 'MiniMaxAI/MiniMax-M2.7', 'moonshotai/Kimi-K2.6']);
  assert.equal(state.activeClaimId, 'claim_001');
  assert.equal(state.challengeRounds['claim_001:0'].challenger.label, 'judge_a');
  assert.equal(state.challengeRounds['claim_001:0'].challengerSelfScore, 82);
  assert.deepEqual(state.challengeRounds['claim_001:0'].jurors.map((item) => item.model.label), ['judge_b', 'judge_c_simulated']);
});
