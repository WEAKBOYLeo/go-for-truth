import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTHORITY_MEDIA_CATALOG,
  AUTHORITY_MEDIA_DOMAINS,
  buildAuthoritySearchPlans,
  findAuthorityMedia,
} from '../src/evidence/authorityMediaCatalog.js';
import { buildEvidenceRoom } from '../src/evidence/evidenceRoom.js';
import { buildEventEvidenceIndexFromClaimReports } from '../src/evidence/eventEvidenceIndex.js';

const claim = {
  id: 'claim_001',
  text: 'Example officials confirmed the election result yesterday.',
  category: 'event',
  entities: ['Example'],
};

class TrackingSearchProvider {
  constructor(authorityResults = []) {
    this.authorityResults = authorityResults;
    this.calls = [];
  }

  async search(query, options) {
    this.calls.push({ query, options });
    return options.queryType === 'authority_media' ? this.authorityResults : [];
  }
}

test('authority media catalog contains 20 unique outlets with stronger China and US representation', () => {
  assert.equal(AUTHORITY_MEDIA_CATALOG.length, 20);
  assert.equal(AUTHORITY_MEDIA_CATALOG.filter((item) => item.region === 'CN').length, 8);
  assert.equal(AUTHORITY_MEDIA_CATALOG.filter((item) => item.region === 'US').length, 6);
  assert.equal(AUTHORITY_MEDIA_CATALOG.filter((item) => item.region === 'GLOBAL').length, 3);
  assert.equal(AUTHORITY_MEDIA_CATALOG.filter((item) => item.region === 'KNOWLEDGE').length, 3);
  assert.equal(new Set(AUTHORITY_MEDIA_CATALOG.map((item) => item.id)).size, 20);
  assert.ok(AUTHORITY_MEDIA_DOMAINS.length >= 20);
  assert.equal(findAuthorityMedia('www.bbc.com')?.id, 'bbc');
  assert.equal(findAuthorityMedia('news.caixin.com')?.id, 'caixin');
  assert.equal(findAuthorityMedia('eol.org')?.sourceKind, 'knowledge');
  assert.ok(findAuthorityMedia('caixin.com').searchPriorityWeight > findAuthorityMedia('bbc.com').searchPriorityWeight);
});

test('stable natural-history claims search knowledge sources before bilingual media', () => {
  const plans = buildAuthoritySearchPlans({
    text: '爱勋爵岛竹节虫生活在加拉帕戈斯群岛',
    textZh: '爱勋爵岛竹节虫生活在加拉帕戈斯群岛',
    textEn: 'The Lord Howe Island stick insect lives in the Galapagos Islands',
    claimMode: 'stable_fact',
    knowledgeDomain: 'natural_history',
  });
  assert.deepEqual(plans.map((plan) => plan.type), ['authority_knowledge', 'authority_media', 'authority_media']);
  assert.equal(plans[0].query.includes('Lord Howe Island'), true);
  assert.equal(plans[0].includeDomains.includes('eol.org'), true);
  assert.equal(plans[1].language, 'zh');
  assert.equal(plans[2].language, 'en');
});

test('evidence room performs authority-media search before the original search plan', async () => {
  const provider = new TrackingSearchProvider();
  const room = await buildEvidenceRoom(
    claim,
    { inputType: 'text', normalizedText: claim.text },
    provider,
    [],
    { queries: [{ id: 'q_001', query: claim.text, type: 'direct', generatedFrom: 'test' }] },
    { searchResultsPerQuery: 5 },
  );

  assert.equal(provider.calls.length, 3);
  assert.equal(provider.calls[0].options.queryType, 'authority_media');
  assert.equal(provider.calls[0].options.searchDepth, 'advanced');
  assert.equal(provider.calls[0].options.maxResults, 20);
  assert.equal(provider.calls[1].options.queryType, 'authority_media');
  assert.equal(provider.calls[2].options.queryType, 'direct');
  assert.equal(room.queryLog[0].type, 'authority_media');
  assert.equal(room.queryLog[0].generatedFrom, 'authority_source_catalog');
});

test('authority-media evidence receives very-high reputation without becoming a primary source', async () => {
  const provider = new TrackingSearchProvider([{
    title: 'BBC confirms Example election result',
    url: 'https://www.bbc.com/news/example-election-result',
    domain: 'bbc.com',
    snippet: 'Example officials confirmed the election result yesterday after the final count.',
    retrievedAt: new Date().toISOString(),
    score: 0.95,
  }]);
  const room = await buildEvidenceRoom(
    claim,
    { inputType: 'text', normalizedText: claim.text },
    provider,
    [],
    { queries: [{ id: 'q_001', query: claim.text, type: 'direct', generatedFrom: 'test' }] },
    { searchResultsPerQuery: 5 },
  );

  assert.equal(room.evidences.length, 1);
  assert.equal(room.evidences[0].sourceType, 'authority_media');
  assert.equal(room.evidences[0].sourceTier, 'secondary');
  assert.equal(room.evidences[0].reputationTier, 'very_high');
  assert.equal(room.evidences[0].searchLane, 'authority_media');
  assert.ok(room.evidences[0].qualityScore >= 0.9);

  const index = buildEventEvidenceIndexFromClaimReports([{ claim, evidenceRoom: room }]);
  assert.equal(index.evidences[0].reputationTier, 'very_high');
  assert.equal(index.evidences[0].searchLane, 'authority_media');
  assert.equal(index.sourcePolicySummary.authorityMediaCount, 1);
  assert.equal(index.sourcePolicySummary.veryHighReputationCount, 1);
});
