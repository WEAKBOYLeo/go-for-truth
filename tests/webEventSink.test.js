import test from 'node:test';
import assert from 'node:assert/strict';
import { createEventSink } from '../src/web/eventSink.js';

test('event sink sequences events and strips sensitive fields', async () => {
  const events = [];
  const sink = createEventSink({ taskId: 'verify_test_12345678', onEvent: (event) => events.push(event), now: () => new Date('2026-07-12T00:00:00.000Z') });
  await sink.emit({ type: 'model.output', payload: { score: 72, apiKey: 'secret', nested: { authorization: 'Bearer x', reason: 'ok' } } });
  await sink.emit({ type: 'task.warning', payload: { message: 'visible' } });
  assert.deepEqual(events.map((event) => event.id), ['evt_000001', 'evt_000002']);
  assert.equal(events[0].taskId, 'verify_test_12345678');
  assert.equal(events[0].payload.apiKey, undefined);
  assert.equal(events[0].payload.nested.authorization, undefined);
  assert.equal(events[0].payload.nested.reason, 'ok');
});
