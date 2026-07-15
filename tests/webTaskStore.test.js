import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskStore, serializeTask } from '../src/web/taskStore.js';

test('task store rejects late domain events after task failure', () => {
  const store = createTaskStore({ maxEvents: 100 });
  const task = store.create({ text: '一个长度足够的事实核验声明。' });
  store.markRunning(task.id);
  store.markFailed(task.id, Object.assign(new Error('stage timeout'), { code: 'stage_timeout' }));
  const eventCount = store.get(task.id).events.length;

  const appended = store.appendEvent(task.id, {
    type: 'challenge.proposed',
    claimId: 'claim_001',
    payload: { round: 1, challengeText: '迟到事件' },
  });

  assert.equal(appended, null);
  assert.equal(store.get(task.id).events.length, eventCount);
});

test('task store reduces idempotent domain entities and replays events', () => {
  const store = createTaskStore({ maxEvents: 100 });
  const task = store.create({ text: '一个长度足够的事实核验声明。', budgetMode: 'fast' });
  store.markRunning(task.id);
  store.appendEvent(task.id, { type: 'claim.extracted', claimId: 'claim_001', payload: { claim: { id: 'claim_001', text: '事实声明' }, total: 1 } });
  store.appendEvent(task.id, { type: 'evidence.added', claimId: 'claim_001', payload: { evidence: { id: 'ev_001', claimId: 'claim_001', url: 'https://example.com/a' } } });
  store.appendEvent(task.id, { type: 'evidence.updated', claimId: 'claim_001', payload: { evidence: { id: 'ev_001', claimId: 'claim_001', url: 'https://example.com/a', qualityScore: 88 } } });
  store.appendEvent(task.id, { type: 'challenge.admitted', claimId: 'claim_001', payload: { entry: { id: 'ind_001', claimId: 'claim_001', challengeText: '证据不足' } } });
  store.appendEvent(task.id, { type: 'challenge.proposed', claimId: 'claim_001', model: { label: 'judge_b' }, payload: { round: 1, cycle: 0, giveUp: true, challengerSelfScore: 0, challengeText: '没有独立新质疑。' } });
  store.appendEvent(task.id, { type: 'challenge.gave_up', claimId: 'claim_001', model: { label: 'judge_b' }, payload: { round: 1, rejectionType: 'challenger_gave_up', challengeText: '没有独立新质疑。', reason: '已有罪证覆盖全部可疑点。' } });
  const snapshot = serializeTask(store.get(task.id));
  assert.equal(Object.keys(snapshot.snapshot.evidences).length, 1);
  assert.equal(snapshot.snapshot.evidences['claim_001:ev_001'].qualityScore, 88);
  assert.equal(snapshot.progress.indictmentCount, 1);
  assert.equal(snapshot.progress.rejectionCount, 1);
  assert.equal(snapshot.snapshot.challengeRounds['claim_001:1'].outcome, 'challenger_gave_up');
  assert.equal(snapshot.budgetMode, 'fast');
  const replay = store.eventsAfter(task.id, 'evt_000002');
  assert.ok(replay.length >= 3);
  assert.ok(replay.every((event) => event.sequence > 2));
});
