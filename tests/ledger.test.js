import test from 'node:test';
import assert from 'node:assert/strict';
import { determineStatus } from '../src/challenge/challengeLedger.js';

test('determineStatus dismisses high confidence dismiss rebuttal', () => {
  assert.equal(determineStatus({}, { position: 'dismiss', confidence: 0.7 }), 'dismissed');
});

test('determineStatus upholds supported challenge', () => {
  assert.equal(determineStatus({}, { position: 'support', confidence: 0.56 }), 'upheld');
});

test('determineStatus keeps uncertain as unresolved', () => {
  assert.equal(determineStatus({}, { position: 'uncertain', confidence: 0.9 }), 'unresolved');
});
