import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEvidenceRoomFromRaw } from '../src/evidence/evidenceRoom.js';
import { buildEventEvidenceIndexFromClaimReports } from '../src/evidence/eventEvidenceIndex.js';

const claim = {
  id: 'claim_001',
  text: 'Project Alpha confirmed a 50 million dollar hack loss yesterday.',
  category: 'number',
  entities: ['Project Alpha'],
};

const queryLog = [{ queryId: 'q_001', query: claim.text, type: 'open_web', generatedFrom: 'test', resultCount: 3 }];

function selectedEvidence(value) {
  return { relation: 'supports', relationScore: 0.9, relevanceScore: 0.9, relevanceGate: 'model_selected', ...value };
}

test('semantic duplicate model-selected evidence enters the same cluster', () => {
  const room = buildEvidenceRoomFromRaw({
    claim,
    queryLog,
    rawEvidences: [
      selectedEvidence({
        title: 'Project Alpha confirms 50 million dollar hack loss',
        url: 'https://official.example.org/project-alpha-hack',
        domain: 'official.example.org',
        snippet: 'Project Alpha confirmed a 50 million dollar hack loss yesterday in an official incident update.',
        score: 0.98,
      }),
      selectedEvidence({
        title: 'Project Alpha confirms 50 million dollar hack losses',
        url: 'https://news-one.example.com/project-alpha-hack-report',
        domain: 'news-one.example.com',
        snippet: 'Project Alpha confirmed a 50 million dollar hack loss yesterday in an official incident update.',
        score: 0.77,
      }),
      selectedEvidence({
        title: 'Independent confirmation for Project Alpha incident',
        url: 'https://security.example.net/project-alpha-timeline',
        domain: 'security.example.net',
        snippet: 'A security researcher confirmed the Project Alpha hack and documented the related loss.',
        score: 0.72,
      }),
    ],
  });

  assert.equal(room.evidences.length, 3);
  assert.equal(room.evidenceQualityProfile.duplicateCount, 1);
  assert.equal(room.evidences[1].clusterId, room.evidences[0].clusterId);
  assert.equal(room.evidences[1].duplicateOf, 'ev_001');
});

test('evidence cap keeps a cluster representative instead of an orphan semantic duplicate', () => {
  const room = buildEvidenceRoomFromRaw({
    claim,
    queryLog,
    maxEvidence: 1,
    rawEvidences: [
      selectedEvidence({
        title: 'Project Alpha confirms hack loss',
        url: 'https://low-score.example.com/project-alpha-hack',
        domain: 'low-score.example.com',
        snippet: 'Project Alpha confirmed a 50 million dollar hack loss yesterday.',
        score: 0.2,
      }),
      selectedEvidence({
        title: 'Project Alpha confirms hack losses',
        url: 'https://high-score.example.com/project-alpha-hack',
        domain: 'high-score.example.com',
        snippet: 'Project Alpha confirmed a 50 million dollar hack loss yesterday.',
        score: 0.99,
      }),
    ],
  });

  assert.equal(room.evidences.length, 1);
  assert.equal(room.evidences[0].url, 'https://high-score.example.com/project-alpha-hack');
  assert.equal(room.evidences[0].duplicateOf, undefined);
  assert.equal(room.evidenceQualityProfile.duplicateCount, 0);
  assert.equal(room.evidenceQualityProfile.independentDomainCount, 1);
});

test('event-level quality does not merge unrelated claim-local cluster IDs', () => {
  const claimReports = ['claim_001', 'claim_002'].map((claimId, index) => ({
    claim: { id: claimId, text: `Claim ${index + 1}` },
    evidenceRoom: {
      queryLog: [],
      evidences: [{
        id: 'ev_001',
        title: `Independent report ${index + 1}`,
        url: `https://source-${index + 1}.example/report`,
        domain: `source-${index + 1}.example`,
        snippet: `Independent evidence for Claim ${index + 1}.`,
        sourceType: 'media',
        sourceTier: 'secondary',
        relation: 'supports',
        relevanceScore: 0.9,
        qualityScore: 0.8,
        clusterId: 'cluster_001',
      }],
    },
  }));

  const index = buildEventEvidenceIndexFromClaimReports(claimReports);
  assert.equal(index.evidences.length, 2);
  assert.equal(new Set(index.evidences.map((evidence) => evidence.clusterId)).size, 2);
  assert.equal(index.qualityProfile.independentDomainCount, 2);
});

test('independentDomainCount is not inflated by semantic duplicate domains', () => {
  const room = buildEvidenceRoomFromRaw({
    claim,
    queryLog,
    rawEvidences: [
      selectedEvidence({
        title: 'Project Alpha confirms 50 million dollar hack loss',
        url: 'https://official.example.org/project-alpha-hack',
        domain: 'official.example.org',
        snippet: 'Project Alpha confirmed a 50 million dollar hack loss yesterday in an official incident update.',
        score: 0.98,
      }),
      selectedEvidence({
        title: 'Project Alpha confirms 50 million dollar hack losses',
        url: 'https://mirror.example.com/project-alpha-hack-report',
        domain: 'mirror.example.com',
        snippet: 'Project Alpha confirmed a 50 million dollar hack loss yesterday in an official incident update.',
        score: 0.76,
      }),
      selectedEvidence({
        title: 'Project Alpha exploit on-chain confirmation',
        url: 'https://etherscan.io/address/project-alpha',
        domain: 'etherscan.io',
        snippet: 'On-chain data confirms Project Alpha exploit transactions and the related loss.',
        score: 0.71,
      }),
    ],
  });

  assert.equal(new Set(room.evidences.map((evidence) => evidence.domain)).size, 3);
  assert.equal(room.evidenceQualityProfile.independentDomainCount, 2);
});
