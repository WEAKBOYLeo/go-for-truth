import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEvidenceRoom } from '../src/evidence/evidenceRoom.js';

class DuplicateProvider {
  async search(query, options) {
    if (options.queryType !== 'open_web') return [];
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

class SelectAllModelProvider {
  async completeJson({ role, messages }) {
    const candidateSection = messages.at(-1).content.split('\n\nCandidates:\n').at(-1);
    const ids = [...new Set([...candidateSection.matchAll(/"candidateId":\s*"([^"]+)"/g)].map((match) => match[1]))];
    return {
      json: { selected: ids.map((candidateId) => ({ candidateId, relation: 'support', relevanceScore: 0.9, reason: 'Direct support.' })), rejected: [] },
      trace: { role, provider: 'test', model: 'moonshotai/Kimi-K2.6', requestId: 'screen_req', createdAt: new Date().toISOString() },
    };
  }
}

test('buildEvidenceRoom deduplicates model-selected URLs', async () => {
  const warnings = [];
  const room = await buildEvidenceRoom(
    {
      id: 'claim_001',
      text: 'Test project confirmed hack loss claim details',
      textZh: 'Test project confirmed hack loss claim details',
      textEn: 'Test project confirmed hack loss claim details',
      claimType: 'current_news',
      claimMode: 'current_event',
      entities: ['Test project'],
    },
    { inputType: 'text', normalizedText: 'Test project confirmed hack loss claim details' },
    new DuplicateProvider(),
    warnings,
    { queries: [{ id: 'q_open_web_001', query: 'Test project confirmed hack loss claim details', type: 'open_web', maxResults: 10 }] },
    { modelProvider: new SelectAllModelProvider(), traces: [] },
  );
  assert.equal(room.evidences.length, 1);
  assert.equal(room.evidences[0].id, 'ev_001');
  assert.equal(room.evidences[0].relevanceGate, 'model_selected');
  assert.equal(room.evidences[0].relation, 'supports');
  assert.equal(room.admissionPolicy, 'model_information_screening_v1');
  assert.ok(room.roomHash);
});
