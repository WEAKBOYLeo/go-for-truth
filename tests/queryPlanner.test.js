import test from 'node:test';
import assert from 'node:assert/strict';
import { planFollowUpQueries, planQueries } from '../src/query/planQueries.js';

test('planQueries creates typed claim-aware queries', () => {
  const plan = planQueries({ id: 'claim_001', text: '项目损失 5000 万美元', category: 'number' }, {});
  assert.equal(plan.claimId, 'claim_001');
  assert.equal(plan.queries.length >= 4, true);
  assert.equal(plan.queries.some((query) => query.type === 'number_check'), true);
  assert.equal(plan.queries.some((query) => query.type === 'official'), true);
});

test('planFollowUpQueries creates challenge-driven queries', () => {
  const plan = planFollowUpQueries(
    { id: 'claim_001', text: '项目被黑客攻击', category: 'event' },
    { id: 'ch_001', failureMode: 'source', targetField: 'source', requiredEvidence: ['官方公告'], citedEvidenceIds: ['ev_001'] },
    { evidences: [{ id: 'ev_001', domain: 'example.com' }] },
  );
  assert.equal(plan.challengeId, 'ch_001');
  assert.equal(plan.queries.length > 0, true);
  assert.equal(plan.queries[0].generatedFrom, 'challenge');
});
