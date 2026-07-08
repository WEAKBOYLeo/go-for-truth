import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEvidenceRoom } from '../src/evidence/evidenceRoom.js';

class DuplicateProvider {
  async search() {
    return [
      {
        title: 'Test project confirmed hack loss',
        url: 'https://example.com/a',
        domain: 'example.com',
        snippet: 'An official update confirmed the test project hack loss and related claim details.',
        retrievedAt: '2026-01-01T00:00:00.000Z',
        score: 0.9,
      },
      {
        title: 'Test project confirmed hack loss duplicate',
        url: 'https://example.com/a',
        domain: 'example.com',
        snippet: 'A duplicate copy of the test project hack loss claim details.',
        retrievedAt: '2026-01-01T00:00:00.000Z',
        score: 0.8,
      },
    ];
  }
}

test('buildEvidenceRoom deduplicates URLs after relevance gating', async () => {
  const warnings = [];
  const room = await buildEvidenceRoom(
    { id: 'claim_001', text: 'Test project confirmed hack loss claim details', entities: ['Test project'] },
    { inputType: 'text', normalizedText: 'Test project confirmed hack loss claim details' },
    new DuplicateProvider(),
    warnings,
  );
  assert.equal(room.evidences.length, 1);
  assert.equal(room.evidences[0].id, 'ev_001');
  assert.equal(room.evidences[0].relevanceGate, 'pass');
  assert.ok(room.roomHash);
});
