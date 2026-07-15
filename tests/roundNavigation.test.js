import test from 'node:test';
import assert from 'node:assert/strict';
import { judgeSeatLetter, roundPhase, seatStage, selectRoundPage } from '../public/js/roundNavigation.js';

const rounds = [
  { claimId: 'claim_001', round: 0 },
  { claimId: 'claim_001', round: 1 },
  { claimId: 'claim_001', round: 2 },
];

test('round navigation follows the latest round until a round is selected', () => {
  assert.deepEqual(selectRoundPage(rounds), { round: rounds[2], index: 2, total: 3 });
  assert.deepEqual(selectRoundPage(rounds, 1), { round: rounds[1], index: 1, total: 3 });
});

test('round navigation keeps an old viewed round while total rounds grow', () => {
  assert.deepEqual(selectRoundPage(rounds, 0), { round: rounds[0], index: 0, total: 3 });
});

test('round navigation clamps stale selections and formats unknown seats safely', () => {
  assert.deepEqual(selectRoundPage(rounds, 99), { round: rounds[2], index: 2, total: 3 });
  assert.equal(judgeSeatLetter('judge_c_simulated'), 'C');
  assert.equal(judgeSeatLetter(undefined), '--');
});

test('round phase exposes incremental challenge and jury progress', () => {
  assert.equal(roundPhase({ status: 'challenging', jurors: [] }, 58), 'challenge');
  assert.equal(roundPhase({ status: 'waiting_jury', challengerSelfScore: 80, jurors: [] }, 58), 'jury_waiting');
  assert.equal(roundPhase({ status: 'jury_review', challengerSelfScore: 80, jurors: [{ confidenceScore: 71 }, {}] }, 58), 'jury_partial');
  assert.equal(roundPhase({ outcome: 'admitted', jurors: [] }, 58), 'complete');
});

test('seat stage overrides stale hearing roles after challenge stage', () => {
  assert.equal(seatStage('v3_challenge_jury', 'running'), 'hearing');
  assert.equal(seatStage('severity', 'running'), 'severity');
  assert.equal(seatStage('final_aggregation', 'running'), 'final');
  assert.equal(seatStage('report_write', 'running'), 'complete');
  assert.equal(seatStage('v3_challenge_jury', 'completed'), 'complete');
});
