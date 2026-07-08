import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateConsensus } from '../src/consensus/aggregateConsensus.js';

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
