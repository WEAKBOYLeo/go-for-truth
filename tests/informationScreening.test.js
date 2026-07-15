import test from 'node:test';
import assert from 'node:assert/strict';
import { appendEvidenceFromQueries, buildEvidenceRoomFromRaw } from '../src/evidence/evidenceRoom.js';
import { screenEvidenceCandidates } from '../src/evidence/informationFilter.js';

const claim = {
  id: 'claim_001',
  text: 'Example officials confirmed the result yesterday.',
  textZh: 'Example 官员昨天确认了结果。',
  textEn: 'Example officials confirmed the result yesterday.',
  claimType: 'current_news',
  claimMode: 'current_event',
};

class FiveResultProvider {
  constructor() {
    this.calls = [];
  }

  async search(query, options) {
    this.calls.push({ query, options });
    return Array.from({ length: 5 }, (_, index) => ({
      title: `Follow-up result ${index + 1}`,
      url: `https://source-${index + 1}.example.com/report`,
      snippet: `Evidence candidate ${index + 1} about Example officials and the result.`,
      publishedAt: '2026-07-14T00:00:00.000Z',
      score: 0.9 - index / 10,
    }));
  }
}

class FirstOnlyModelProvider {
  constructor(select = true) {
    this.select = select;
    this.calls = [];
  }

  async completeJson({ role, messages }) {
    this.calls.push({ role, messages });
    const candidateSection = messages.at(-1).content.split('\n\nCandidates:\n').at(-1);
    const ids = [...new Set([...candidateSection.matchAll(/"candidateId":\s*"([^"]+)"/g)].map((match) => match[1]))];
    return {
      json: this.select ? {
        selected: [{ candidateId: ids[0], relation: 'refute', relevanceScore: 0.93, confidence: 0.9, reason: 'Directly contradicts the hypothesis.' }],
        rejected: ids.slice(1).map((candidateId) => ({ candidateId, reason: 'Does not directly prove the hypothesis.' })),
      } : {
        selected: [],
        rejected: ids.map((candidateId) => ({ candidateId, reason: 'Does not provide evidence for the hypothesis.' })),
      },
      trace: { role, provider: 'test', model: 'moonshotai/Kimi-K2.6', requestId: `req_${this.calls.length}`, createdAt: new Date().toISOString() },
    };
  }
}

function emptyRoom() {
  return buildEvidenceRoomFromRaw({ claim, rawEvidences: [], queryLog: [] });
}

const followUpPlan = {
  challengeId: 'challenge_001',
  maxSearchCalls: 1,
  hypothesis: 'The official confirmation may not exist.',
  queryReason: 'Search for a direct source testing whether the confirmation exists.',
  expectedEvidence: 'A direct denial or official confirmation.',
  queries: [{ id: 'q_follow_001', query: 'Example result official confirmation denied', type: 'v3_meta_verdict', generatedFrom: 'v3_challenger' }],
};

test('follow-up search returns five candidates and admits exactly one screened result', async () => {
  const searchProvider = new FiveResultProvider();
  const modelProvider = new FirstOnlyModelProvider(true);
  const room = await appendEvidenceFromQueries(emptyRoom(), claim, followUpPlan, searchProvider, {
    modelProvider,
    traces: [],
    warnings: [],
  });

  assert.equal(searchProvider.calls.length, 1);
  assert.equal(searchProvider.calls[0].options.maxResults, 5);
  assert.equal(room.newEvidenceCount, 1);
  assert.equal(room.evidences.length, 1);
  assert.equal(room.refutingEvidence.length, 1);
  assert.equal(room.queryLog[0].resultCount, 5);
  assert.equal(room.queryLog[0].selectedCount, 1);
  assert.equal(room.queryLog[0].rejectedCount, 4);
  assert.equal(room.queryLog[0].queryReason, followUpPlan.queryReason);
  assert.equal(room.screeningLog[0].hypothesis, followUpPlan.hypothesis);
});

test('follow-up keeps the hypothesis but rejects all five results when none provide evidence', async () => {
  const searchProvider = new FiveResultProvider();
  const room = await appendEvidenceFromQueries(emptyRoom(), claim, followUpPlan, searchProvider, {
    modelProvider: new FirstOnlyModelProvider(false),
    traces: [],
    warnings: [],
  });

  assert.equal(room.newEvidenceCount, 0);
  assert.equal(room.evidences.length, 0);
  assert.equal(room.rejectedEvidenceCount, 5);
  assert.equal(room.screeningLog[0].hypothesis, followUpPlan.hypothesis);
  assert.equal(room.screeningLog[0].selectedCount, 0);
});

test('information screening records candidates as rejected when the model is unavailable', async () => {
  const warnings = [];
  const result = await screenEvidenceCandidates({
    claim,
    candidates: [
      { candidateId: 'candidate_001', title: 'First', url: 'https://one.example/report' },
      { candidateId: 'candidate_002', title: 'Second', url: 'https://two.example/report' },
    ],
    limit: 1,
    traces: [],
    warnings,
    screeningType: 'follow_up_hypothesis',
    hypothesis: followUpPlan.hypothesis,
    queryReason: followUpPlan.queryReason,
    expectedEvidence: followUpPlan.expectedEvidence,
  });

  assert.equal(result.rejected.length, 2);
  assert.equal(result.screening.candidateCount, 2);
  assert.equal(result.screening.rejectedCount, 2);
  assert.equal(result.screening.hypothesis, followUpPlan.hypothesis);
  assert.equal(result.screening.queryReason, followUpPlan.queryReason);
  assert.equal(warnings.length, 1);
});

test('information screening never admits an unknown relation or invented candidate ID', async () => {
  const modelProvider = {
    async completeJson() {
      return {
        json: { selected: [
          { candidateId: 'candidate_001', relation: 'context', reason: 'Only background.' },
          { candidateId: 'invented', relation: 'support', reason: 'Invented ID.' },
        ] },
        trace: { provider: 'test', model: 'test', requestId: 'req_invalid' },
      };
    },
  };
  const result = await screenEvidenceCandidates({
    claim,
    candidates: [{ candidateId: 'candidate_001', title: 'Background', url: 'https://example.com/background', snippet: 'Context only.' }],
    limit: 1,
    modelProvider,
    traces: [],
    warnings: [],
  });
  assert.equal(result.selected.length, 0);
  assert.equal(result.rejected.length, 1);
});
