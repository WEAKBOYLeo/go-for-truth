import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEvidenceRoom } from '../src/evidence/evidenceRoom.js';

class DuplicateProvider {
  async search() {
    return [
      { title: 'A', url: 'https://example.com/a', domain: 'example.com', snippet: 'one', retrievedAt: '2026-01-01T00:00:00.000Z' },
      { title: 'A duplicated', url: 'https://example.com/a', domain: 'example.com', snippet: 'two', retrievedAt: '2026-01-01T00:00:00.000Z' },
    ];
  }
}

test('buildEvidenceRoom deduplicates URLs', async () => {
  const warnings = [];
  const room = await buildEvidenceRoom(
    { id: 'claim_001', text: 'test claim' },
    { inputType: 'text', normalizedText: 'test claim' },
    new DuplicateProvider(),
    warnings,
  );
  assert.equal(room.evidences.length, 1);
  assert.equal(room.evidences[0].id, 'ev_001');
  assert.ok(room.roomHash);
});
