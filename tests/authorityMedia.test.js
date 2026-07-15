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

const newsClaim = {
  id: 'claim_001',
  text: 'Example officials confirmed the election result yesterday.',
  textZh: 'Example 官员昨天确认了选举结果。',
  textEn: 'Example officials confirmed the election result yesterday.',
  claimType: 'current_news',
  claimMode: 'current_event',
  category: 'event',
  entities: ['Example'],
};

class TrackingSearchProvider {
  constructor() {
    this.calls = [];
  }

  async search(query, options) {
    this.calls.push({ query, options });
    return Array.from({ length: options.maxResults }, (_, index) => ({
      title: `${options.queryType} result ${index + 1} for Example`,
      url: `https://${options.includeDomains?.[index % options.includeDomains.length] || `open-${index + 1}.example.com`}/${options.queryType}/${index + 1}`,
      snippet: `Example officials confirmed the election result yesterday. Candidate ${index + 1}.`,
      retrievedAt: '2026-07-15T00:00:00.000Z',
      publishedAt: '2026-07-14T00:00:00.000Z',
      score: 1 - index / 100,
    }));
  }
}

class SelectingModelProvider {
  async completeJson({ role, messages }) {
    assert.equal(role, 'information_screener');
    const content = messages.at(-1).content;
    const candidateSection = content.split('\n\nCandidates:\n').at(-1);
    const ids = [...new Set([...candidateSection.matchAll(/"candidateId":\s*"([^"]+)"/g)].map((match) => match[1]))];
    const limit = Number(content.match(/"maxSelections":\s*(\d+)/)?.[1] || 0);
    const selectedIds = ids.slice(0, limit);
    return {
      json: {
        selected: selectedIds.map((candidateId, index) => ({
          candidateId,
          relation: index % 2 === 0 ? 'support' : 'refute',
          relevanceScore: 0.95,
          confidence: 0.9,
          reason: 'Directly addresses the Claim.',
        })),
        rejected: ids.slice(limit).map((candidateId) => ({ candidateId, reason: 'Lower-ranked candidate.' })),
      },
      trace: { role, provider: 'test', model: 'moonshotai/Kimi-K2.6', requestId: `req_${Date.now()}`, createdAt: new Date().toISOString() },
    };
  }
}

test('high-trust catalog contains the locked ten sources', () => {
  assert.equal(AUTHORITY_MEDIA_CATALOG.length, 10);
  assert.equal(AUTHORITY_MEDIA_CATALOG.filter((item) => item.region === 'CN').length, 3);
  assert.equal(AUTHORITY_MEDIA_CATALOG.filter((item) => ['US', 'UK', 'JP'].includes(item.region)).length, 3);
  assert.equal(AUTHORITY_MEDIA_CATALOG.filter((item) => item.region === 'GLOBAL').length, 1);
  assert.equal(AUTHORITY_MEDIA_CATALOG.filter((item) => item.region === 'KNOWLEDGE').length, 3);
  assert.equal(new Set(AUTHORITY_MEDIA_CATALOG.map((item) => item.id)).size, 10);
  assert.equal(AUTHORITY_MEDIA_DOMAINS.includes('people.com.cn'), true);
  assert.equal(findAuthorityMedia('www.bbc.com')?.id, 'bbc');
  assert.equal(findAuthorityMedia('naturalhistory.si.edu')?.id, 'smithsonian');
  assert.equal(findAuthorityMedia('britishmuseum.org')?.sourceKind, 'knowledge');
  assert.equal(findAuthorityMedia('reuters.com')?.credibilityWeight, 1);
});

test('current-news Claim creates Chinese and international ten-result pools', () => {
  const plans = buildAuthoritySearchPlans(newsClaim);
  assert.deepEqual(plans.map((plan) => plan.id), ['hq_news_zh', 'hq_news_en']);
  assert.deepEqual(plans[0].includeDomains, ['xinhuanet.com', 'cctv.com', 'people.com.cn']);
  assert.deepEqual(plans[1].includeDomains, ['apnews.com', 'bbc.com', 'bbc.co.uk', 'nhk.or.jp', 'reuters.com']);
  assert.equal(plans.every((plan) => plan.maxResults === 10 && plan.sourceWeight === 1), true);
});

test('factual Claim searches only the three factual sources', () => {
  const plans = buildAuthoritySearchPlans({
    text: 'The Rosetta Stone records a decree in three scripts.',
    textEn: 'The Rosetta Stone records a decree in three scripts.',
    claimType: 'factual',
    claimMode: 'stable_fact',
  });
  assert.equal(plans.length, 1);
  assert.equal(plans[0].type, 'high_trust_factual');
  assert.deepEqual(plans[0].includeDomains, ['si.edu', 'britannica.com', 'britishmuseum.org']);
  assert.equal(plans[0].maxResults, 10);
});

test('high-trust collection rejects provider results outside the local domain whitelist', async () => {
  const provider = {
    async search(_query, options) {
      if (options.queryType === 'open_web') return [];
      return [
        { title: 'British Museum Rosetta Stone', url: 'https://www.britishmuseum.org/collection/rosetta-stone', snippet: 'The decree uses hieroglyphic, Demotic, and Greek scripts.', score: 0.9 },
        { title: 'Out-of-domain mirror', url: 'https://en.wikipedia.org/wiki/Rosetta_Stone', snippet: 'The decree uses three scripts.', score: 0.99 },
      ];
    },
  };
  const factualClaim = {
    id: 'claim_fact', text: '罗塞塔石碑包含三种文字。', textEn: 'The Rosetta Stone contains three scripts.',
    claimType: 'factual', claimMode: 'stable_fact', knowledgeDomain: 'history',
  };
  const room = await buildEvidenceRoom(
    factualClaim,
    { inputType: 'text', normalizedText: factualClaim.text },
    provider,
    [],
    { queries: [{ id: 'q_open_web_001', query: factualClaim.textEn, type: 'open_web', maxResults: 10 }] },
    { modelProvider: new SelectingModelProvider(), traces: [] },
  );

  assert.equal(room.queryLog[0].providerResultCount, 2);
  assert.equal(room.queryLog[0].resultCount, 1);
  assert.equal(room.queryLog[0].domainRejectedCount, 1);
  assert.equal(room.evidences.length, 1);
  assert.equal(room.evidences[0].domain, 'britishmuseum.org');
  assert.equal(room.evidences[0].sourceWeight, 1);
});

test('high-trust collection validates the URL hostname instead of trusting provider domain metadata', async () => {
  const provider = {
    async search(_query, options) {
      if (options.queryType === 'open_web') return [];
      return [{
        title: 'Spoofed Britannica result',
        url: 'https://evil.example/forged-result',
        domain: 'britannica.com',
        snippet: 'A provider-controlled domain field must not establish high-trust provenance.',
        score: 1,
      }];
    },
  };
  const factualClaim = {
    id: 'claim_fact_spoof', text: '罗塞塔石碑包含三种文字。', textEn: 'The Rosetta Stone contains three scripts.',
    claimType: 'factual', claimMode: 'stable_fact', knowledgeDomain: 'history',
  };
  const room = await buildEvidenceRoom(
    factualClaim,
    { inputType: 'text', normalizedText: factualClaim.text },
    provider,
    [],
    { queries: [] },
    { modelProvider: new SelectingModelProvider(), traces: [] },
  );

  assert.equal(room.queryLog[0].providerResultCount, 1);
  assert.equal(room.queryLog[0].resultCount, 0);
  assert.equal(room.queryLog[0].domainRejectedCount, 1);
  assert.equal(room.evidences.length, 0);
});

test('news collection screens twenty high-trust candidates to six and open web to two', async () => {
  const provider = new TrackingSearchProvider();
  const traces = [];
  const room = await buildEvidenceRoom(
    newsClaim,
    { inputType: 'text', normalizedText: newsClaim.text },
    provider,
    [],
    { queries: [{ id: 'q_open_web_001', query: newsClaim.text, type: 'open_web', generatedFrom: 'test', maxResults: 10 }] },
    { modelProvider: new SelectingModelProvider(), traces },
  );

  assert.equal(provider.calls.length, 3);
  assert.equal(provider.calls.every((call) => call.options.maxResults === 10), true);
  assert.equal(provider.calls[0].options.includeDomains.length, 3);
  assert.equal(provider.calls[1].options.includeDomains.length, 5);
  assert.equal(provider.calls[2].options.includeDomains, undefined);
  assert.equal(room.evidences.length, 8);
  assert.equal(room.evidences.filter((item) => item.trustTier === 'high_trust').length, 6);
  assert.equal(room.evidences.filter((item) => item.trustTier === 'open_web').length, 2);
  assert.equal(room.evidences.filter((item) => item.sourceWeight === 1).length, 6);
  assert.equal(room.contextEvidence.length, 0);
  assert.equal(room.screeningLog.length, 2);
  assert.equal(traces.length, 2);

  const index = buildEventEvidenceIndexFromClaimReports([{ claim: newsClaim, evidenceRoom: room }]);
  assert.equal(index.sourcePolicySummary.highTrustCount, 6);
  assert.equal(index.sourcePolicySummary.openWebCount, 2);
});
