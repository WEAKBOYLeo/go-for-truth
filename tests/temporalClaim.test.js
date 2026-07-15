import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeClaimRecord } from '../src/claims/claimVariants.js';
import { detectTemporalExpression, enrichClaimTemporalContext } from '../src/claims/temporalContext.js';

test('relative-time Claim becomes current news against a fixed UTC reference time', () => {
  const claim = normalizeClaimRecord({
    text: '该公司最近发布了新的季度报告。',
    textZh: '该公司最近发布了新的季度报告。',
    textEn: 'The company recently released a new quarterly report.',
    claimType: 'factual',
    claimMode: 'stable_fact',
  }, 0, { referenceTime: '2026-07-15T12:30:00.000Z' });

  assert.equal(claim.claimType, 'current_news');
  assert.equal(claim.claimMode, 'current_event');
  assert.equal(claim.temporalExpression, '最近');
  assert.equal(claim.referenceTime, '2026-07-15T12:30:00.000Z');
  assert.equal(claim.resolvedTimeRange.start, '2026-06-15T12:30:00.000Z');
  assert.equal(claim.resolvedTimeRange.end, '2026-07-15T12:30:00.000Z');
  assert.equal(claim.resolvedTimeRange.basis, 'rolling_30_days');
});

test('factual Claim has no temporal range', () => {
  const claim = enrichClaimTemporalContext({
    text: 'The Rosetta Stone contains a decree in three scripts.',
    claimMode: 'stable_fact',
  }, '2026-07-15T12:30:00.000Z');

  assert.equal(claim.claimType, 'factual');
  assert.equal(claim.referenceTime, null);
  assert.equal(claim.resolvedTimeRange, null);
});

test('an unrecognized absolute time expression does not turn a stable fact into current news', () => {
  const claim = enrichClaimTemporalContext({
    text: 'The mission landed on the Moon in 1969.',
    claimType: 'factual',
    claimMode: 'stable_fact',
    temporalExpression: 'in 1969',
  }, '2026-07-15T12:30:00.000Z');

  assert.equal(claim.claimType, 'factual');
  assert.equal(claim.claimMode, 'stable_fact');
  assert.equal(claim.temporalExpression, null);
  assert.equal(claim.referenceTime, null);
  assert.equal(claim.resolvedTimeRange, null);
});

test('UTC calendar expressions resolve deterministically', () => {
  const claim = enrichClaimTemporalContext({ text: '该事件昨天发生。' }, '2026-07-15T12:30:00.000Z');
  assert.equal(detectTemporalExpression(claim.text), '昨天');
  assert.equal(claim.resolvedTimeRange.start, '2026-07-14T00:00:00.000Z');
  assert.equal(claim.resolvedTimeRange.end, '2026-07-14T23:59:59.999Z');
});
