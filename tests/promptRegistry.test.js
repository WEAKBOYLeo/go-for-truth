import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPromptBundle, promptMetadata, promptRegistrySummary } from '../src/gonka/prompts.js';

const requiredChecklistTerms = [
  /Source authority|信源|authority/i,
  /Timeliness|时效|stale/i,
  /Contradictions|矛盾|conflict/i,
  /Reasoning quality|推理|causal/i,
  /Multimedia|图片|video|audio|metadata/i,
  /Debunking|打假|fact-check|clarification/i,
];

test('prompt registry is model agnostic and role based', () => {
  const summary = promptRegistrySummary();
  assert.equal(summary.modelAgnostic, true);
  for (const role of ['challenger', 'rebuttal_reviewer', 'juror', 'severity_assessor', 'final_aggregator']) {
    assert.ok(summary.roles[role], `missing role ${role}`);
    assert.match(summary.roles[role].promptId, /_v\d/);
  }
  const serialized = JSON.stringify(summary);
  assert.doesNotMatch(serialized, /deepseek|openai|claude|minimax|kimi/i);
});

test('adversarial prompts include authority, timeliness, contradiction, reasoning, multimedia, and debunking checks', () => {
  const bundle = buildPromptBundle('challenger', {
    claim: { text: '示例 claim' },
    evidenceRoom: { evidences: [] },
    pendingItem: { existingIndictments: [] },
  });
  const combined = `${bundle.system}\n${bundle.user}`;
  for (const pattern of requiredChecklistTerms) assert.match(combined, pattern);
  assert.match(combined, /challengeValidityScore/);
  assert.match(combined, /suggestedSearchQueries/);
  assert.match(combined, /giveUp/);
  assert.match(combined, /repeat|paraphrase|narrow|broaden|covered/i);
});

test('model prompts expose active evidence but never quarantined evidence content', () => {
  const bundle = buildPromptBundle('challenger', {
    claim: { text: '示例 claim' },
    evidenceRoom: {
      evidences: [{ id: 'ev_001', snippet: 'active evidence marker' }],
      quarantinedEvidence: [{ snippet: 'QUARANTINED_NOISE_MARKER' }],
      rejectedEvidence: [{ snippet: 'REJECTED_NOISE_MARKER' }],
    },
    pendingItem: {},
  });
  assert.match(bundle.user, /active evidence marker/);
  assert.doesNotMatch(bundle.user, /QUARANTINED_NOISE_MARKER|REJECTED_NOISE_MARKER/);
});

test('claim extractor prompt requires bilingual aligned variants and knowledge classification', () => {
  const bundle = buildPromptBundle('claim_extractor', { inputText: '爱勋爵岛竹节虫生活在加拉帕戈斯群岛' });
  assert.match(bundle.user, /textZh/);
  assert.match(bundle.user, /textEn/);
  assert.match(bundle.user, /claimMode/);
  assert.match(bundle.user, /knowledgeDomain/);
  assert.equal(bundle.schemaVersion, 'claim_extraction_schema_v2.0.0');
});

test('juror and final aggregator expose unified prompt metadata', () => {
  const juror = promptMetadata('v3_juror');
  const final = promptMetadata('v3_final_aggregator');
  assert.equal(juror.role, 'juror');
  assert.equal(final.role, 'final_aggregator');
  assert.ok(juror.promptVersion);
  assert.ok(final.schemaVersion);
});
