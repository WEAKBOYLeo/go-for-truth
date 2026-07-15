import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeClaimRecord } from '../src/claims/claimVariants.js';

test('claim record keeps aligned Chinese and English variants under one claim id', () => {
  const claim = normalizeClaimRecord({
    text: '爱勋爵岛竹节虫生活在加拉帕戈斯群岛。',
    textZh: '爱勋爵岛竹节虫生活在加拉帕戈斯群岛。',
    textEn: 'The Lord Howe Island stick insect lives in the Galapagos Islands.',
    category: 'identity',
    importance: 'high',
    claimMode: 'stable_fact',
    knowledgeDomain: 'natural_history',
    entities: ['爱勋爵岛竹节虫', 'Lord Howe Island stick insect'],
    invariantSlots: { species: 'Dryococelus australis', location: 'Galapagos Islands' },
  }, 0);

  assert.equal(claim.id, 'claim_001');
  assert.equal(claim.textZh.includes('爱勋爵岛竹节虫'), true);
  assert.equal(claim.textEn.includes('Lord Howe Island stick insect'), true);
  assert.equal(claim.claimMode, 'stable_fact');
  assert.equal(claim.knowledgeDomain, 'natural_history');
  assert.equal(claim.originalLanguage, 'zh');
  assert.ok(claim.hash);
});

test('claim mode and knowledge domain fall back to deterministic natural-history detection', () => {
  const claim = normalizeClaimRecord({ text: '爱勋爵岛竹节虫的原生分布位于鲍尔斯金字塔。' }, 0);
  assert.equal(claim.claimMode, 'stable_fact');
  assert.equal(claim.knowledgeDomain, 'natural_history');
});
