import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEvidenceQualityProfile, enrichEvidenceQuality } from '../src/evidence/evidenceQuality.js';
import { scoreClaim } from '../src/scoring/truthScore.js';

function buildEvidenceRoom() {
  const evidences = [
    enrichEvidenceQuality({
      id: 'ev_001',
      sourceType: 'official',
      sourceTier: 'primary',
      relation: 'supports',
      relationScore: 0.82,
      domain: 'official.example.org',
      url: 'https://official.example.org/incident',
      relevanceScore: 0.92,
      relevanceGate: 'pass',
      clusterId: 'cluster_001',
    }),
    enrichEvidenceQuality({
      id: 'ev_002',
      sourceType: 'media',
      relation: 'context',
      relationScore: 0.42,
      domain: 'news.example.com',
      url: 'https://news.example.com/incident',
      relevanceScore: 0.74,
      relevanceGate: 'pass',
      clusterId: 'cluster_002',
    }),
  ];
  return { evidences, evidenceQualityProfile: buildEvidenceQualityProfile(evidences) };
}

test('disputed consensus adds model_disputed modifier and avoids extreme verdicts', () => {
  const score = scoreClaim(
    { id: 'claim_001', text: 'Project Alpha confirmed a hack loss.' },
    buildEvidenceRoom(),
    { challenges: [], suspiciousPoints: [] },
    { checkability: 0.9, ambiguityWarnings: [] },
    {
      claimId: 'claim_001',
      agreementLevel: 'disputed',
      consensusScore: 50,
      consensusNote: 'Verifier A supported the claim while Verifier B refuted it.',
      verifierResults: [],
    },
  );

  assert.ok(score.verdictModifiers.includes('model_disputed'));
  assert.notEqual(score.priorSupportVerdict, 'supported');
  assert.notEqual(score.priorSupportVerdict, 'refuted');
  assert.equal(score.priorSupportScore > 20 && score.priorSupportScore < 80, true);
  assert.match(score.whyNotHigher.join('\n'), /分歧|disputed|模型/);
});
