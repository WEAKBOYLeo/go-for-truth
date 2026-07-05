import test from 'node:test';
import assert from 'node:assert/strict';
import { parseModelJson } from '../src/gonka/parseModelJson.js';

test('parseModelJson extracts fenced JSON', () => {
  const parsed = parseModelJson('```json\n{"ok":true}\n```');
  assert.equal(parsed.ok, true);
});

test('parseModelJson repairs trailing commas', () => {
  const parsed = parseModelJson('{"items":[1,2,],}');
  assert.deepEqual(parsed.items, [1, 2]);
});
