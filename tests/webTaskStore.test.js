import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskStore, serializeTask } from '../src/web/taskStore.js';

test('task store reduces idempotent domain entities and replays events', () => {
  const store = createTaskStore({ maxEvents: 100 });
  const task = store.create({ text: '一个长度足够的事实核验声明。', budgetMode: 'fast' });
  store.markRunning(task.id);
  store.appendEvent(task.id, { type: 'claim.extracted', claimId: 'claim_001', payload: { claim: { id: 'claim_001', text: '事实声明' }, total: 1 } });
  store.appendEvent(task.id, { type: 'evidence.added', claimId: 'claim_001', payload: { evidence: { id: 'ev_001', claimId: 'claim_001', url: 'https://example.com/a' } } });
  store.appendEvent(task.id, { type: 'evidence.updated', claimId: 'claim_001', payload: { evidence: { id: 'ev_001', claimId: 'claim_001', url: 'https://example.com/a', qualityScore: 88 } } });
  store.appendEvent(task.id, { type: 'challenge.admitted', claimId: 'claim_001', payload: { entry: { id: 'ind_001', claimId: 'claim_001', challengeText: '证据不足' } } });
  const snapshot = serializeTask(store.get(task.id));
  assert.equal(Object.keys(snapshot.snapshot.evidences).length, 1);
  assert.equal(snapshot.snapshot.evidences['claim_001:ev_001'].qualityScore, 88);
  assert.equal(snapshot.progress.indictmentCount, 1);
  const replay = store.eventsAfter(task.id, 'evt_000002');
  assert.ok(replay.length >= 3);
  assert.ok(replay.every((event) => event.sequence > 2));
});
