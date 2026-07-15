import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEvidenceQualityProfile, enrichEvidenceQuality } from '../src/evidence/evidenceQuality.js';

test('enrichEvidenceQuality assigns source tier and quality score', () => {
  const evidence = enrichEvidenceQuality({ sourceType: 'official', relation: 'supports', domain: 'official.example', url: 'https://official.example/a' });
  assert.equal(evidence.sourceTier, 'primary');
  assert.equal(evidence.qualityScore > 0.8, true);
});

test('explicit high-trust source weight participates in quality scoring', () => {
  const evidence = enrichEvidenceQuality({
    sourceType: 'authority_media',
    sourceWeight: 1,
    relation: 'supports',
    relationScore: 0.9,
    relevanceScore: 0.9,
    freshnessScore: 1,
    domain: 'reuters.com',
    url: 'https://reuters.com/example',
  });
  assert.equal(evidence.sourceWeight, 1);
  assert.equal(evidence.qualityScore >= 0.9, true);
});

test('buildEvidenceQualityProfile summarizes evidence relations', () => {
  const profile = buildEvidenceQualityProfile([
    enrichEvidenceQuality({ sourceType: 'official', relation: 'supports', domain: 'a.com', url: 'https://a.com/1' }),
    enrichEvidenceQuality({ sourceType: 'media', relation: 'refutes', domain: 'b.com', url: 'https://b.com/1' }),
  ]);
  assert.equal(profile.evidenceCount, 2);
  assert.equal(profile.supportCount, 1);
  assert.equal(profile.refuteCount, 1);
  assert.equal(profile.conflictLevel > 0, true);
});
