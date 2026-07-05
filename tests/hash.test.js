import test from 'node:test';
import assert from 'node:assert/strict';
import { hashObject, stableStringify } from '../src/audit/hash.js';

 test('stableStringify sorts object keys', () => {
  assert.equal(stableStringify({ b: 2, a: 1 }), '{"a":1,"b":2}');
});

test('hashObject is stable for same semantic object', () => {
  assert.equal(hashObject({ b: 2, a: 1 }), hashObject({ a: 1, b: 2 }));
});
