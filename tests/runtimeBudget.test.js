import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRuntimeBudget, normalizeBudgetMode } from '../src/runtime/budget.js';

test('challenge intensity profiles map to requested search and cycle limits', () => {
  const fast = buildRuntimeBudget({ budgetMode: 'fast' });
  assert.equal(fast.mode, 'fast');
  assert.equal(fast.v3MaxChallengeCycles, 1);
  assert.equal(fast.v3ChallengeSearchCycles, 0);
  assert.equal(fast.enableLegacyFollowUpSearch, false);

  const medium = buildRuntimeBudget({ budgetMode: 'medium' });
  assert.equal(medium.mode, 'medium');
  assert.equal(medium.v3MaxChallengeCycles, 3);
  assert.equal(medium.v3ChallengeSearchCycles, 1);
  assert.equal(medium.v3MaxSearchCallsPerMetaVerdict, 1);

  const forever = buildRuntimeBudget({ budgetMode: 'forever' });
  assert.equal(forever.mode, 'forever');
  assert.equal(forever.v3MaxChallengeCycles, 10);
  assert.equal(forever.v3ChallengeSearchCycles, 10);
  assert.equal(forever.v3RequiredSaturationCycles, 1);
});

test('legacy budget names remain compatible but normalize to new names', () => {
  assert.equal(normalizeBudgetMode('normal'), 'medium');
  assert.equal(normalizeBudgetMode('strict'), 'forever');
  assert.equal(normalizeBudgetMode('unknown'), 'medium');
});
