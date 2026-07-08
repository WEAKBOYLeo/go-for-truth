import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEvidenceRelevance } from '../src/evidence/relevanceGate.js';

const claim = {
  id: 'claim_001',
  text: '某项目昨天被黑客攻击，损失 5000 万美元，团队试图隐瞒消息。',
  entities: ['某项目'],
};

test('authority page without claim overlap is low relevance or rejected', () => {
  const result = evaluateEvidenceRelevance(claim, {
    title: 'SEC investor education homepage',
    url: 'https://sec.gov/',
    snippet: 'Investor alerts, market structure, forms and investor education resources.',
    score: 0.01,
  });

  assert.ok(['low_relevance', 'reject'].includes(result.relevanceGate));
  assert.equal(result.relevanceScore < 0.15, true);
});

test('listing pages receive a relevance penalty', () => {
  const specific = evaluateEvidenceRelevance(claim, {
    title: '某项目被黑客攻击损失 5000 万美元',
    snippet: '官方公告确认某项目昨天发生攻击并披露损失 5000 万美元。',
    score: 0.9,
    isListingPage: false,
  });
  const listing = evaluateEvidenceRelevance(claim, {
    title: '某项目被黑客攻击损失 5000 万美元',
    snippet: '官方公告确认某项目昨天发生攻击并披露损失 5000 万美元。',
    score: 0.9,
    isListingPage: true,
  });

  assert.equal(specific.relevanceGate, 'pass');
  assert.equal(listing.relevanceScore < specific.relevanceScore, true);
});
