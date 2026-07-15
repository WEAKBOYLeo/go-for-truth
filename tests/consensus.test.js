import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateConsensus } from '../src/consensus/aggregateConsensus.js';
import { runIndependentVerifiers } from '../src/consensus/independentVerify.js';

const base = {
  provider: 'gonka',
  model: 'mock',
  confidence: 0.7,
  reasoning: 'reasoned',
  citedEvidenceIds: ['ev_001'],
  gonkaRequestId: 'req-1',
  shardId: '23010',
};

function consensus(left, right) {
  return aggregateConsensus('claim_001', [
    { ...base, role: 'verifier_a', ...left },
    { ...base, role: 'verifier_b', gonkaRequestId: 'req-2', shardId: '22760', ...right },
  ]);
}

test('aggregateConsensus returns high agreement for aligned verifier results', () => {
  const result = consensus({ verdict: 'supported', score: 86 }, { verdict: 'supported', score: 78 });
  assert.equal(result.agreementLevel, 'high');
  assert.equal(result.verifierResults[0].gonkaRequestId, 'req-1');
  assert.equal(result.verifierResults[1].shardId, '22760');
});

test('aggregateConsensus returns medium agreement for adjacent verdicts', () => {
  const result = consensus({ verdict: 'supported', score: 82 }, { verdict: 'likely_supported', score: 62 });
  assert.equal(result.agreementLevel, 'medium');
});

test('aggregateConsensus returns low agreement for material uncertainty', () => {
  const result = consensus({ verdict: 'supported', score: 72 }, { verdict: 'uncertain', score: 48 });
  assert.equal(result.agreementLevel, 'low');
});

test('aggregateConsensus returns disputed for directionally conflicting verdicts', () => {
  const result = consensus({ verdict: 'supported', score: 88 }, { verdict: 'refuted', score: 16 });
  assert.equal(result.agreementLevel, 'disputed');
  assert.equal(result.consensusScore > 35 && result.consensusScore < 65, true);
  assert.match(result.consensusNote, /conflicting|分歧|Different vendor/i);
});

test('independent verifiers run sequentially for rate-limited Gonka keys', async () => {
  let activeCalls = 0;
  let maxActiveCalls = 0;
  const roleOrder = [];
  const traces = [];
  const modelProvider = {
    async completeJson({ role }) {
      activeCalls += 1;
      maxActiveCalls = Math.max(maxActiveCalls, activeCalls);
      roleOrder.push(role);
      await new Promise((resolve) => setTimeout(resolve, 5));
      activeCalls -= 1;
      return {
        json: { verdict: 'supported', score: 80, confidence: 0.8, reasoning: 'supported', citedEvidenceIds: ['ev_001'] },
        trace: { role, provider: 'gonka', model: role, requestId: `req-${role}` },
      };
    },
  };
  const result = await runIndependentVerifiers(
    { id: 'claim_001', text: 'Test claim' },
    { evidences: [{ id: 'ev_001', title: 'Evidence' }] },
    modelProvider,
    traces,
  );
  assert.equal(maxActiveCalls, 1);
  assert.deepEqual(roleOrder, ['verifier_a', 'verifier_b']);
  assert.equal(result.verifierResults.length, 2);
  assert.equal(traces.length, 2);
});
