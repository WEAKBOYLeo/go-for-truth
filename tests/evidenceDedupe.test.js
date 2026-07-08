import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEvidenceRoomFromRaw } from '../src/evidence/evidenceRoom.js';

const claim = {
  id: 'claim_001',
  text: 'Project Alpha confirmed a 50 million dollar hack loss yesterday.',
  category: 'number',
  entities: ['Project Alpha'],
};

const queryLog = [{ queryId: 'q_001', query: claim.text, type: 'direct', generatedFrom: 'test', resultCount: 3 }];

test('semantic duplicate evidence enters the same cluster', () => {
  const room = buildEvidenceRoomFromRaw({
    claim,
    queryLog,
    rawEvidences: [
      {
        title: 'Project Alpha confirms 50 million dollar hack loss',
        url: 'https://official.example.org/project-alpha-hack',
        domain: 'official.example.org',
        snippet: 'Project Alpha confirmed a 50 million dollar hack loss yesterday in an official incident update.',
        score: 0.98,
      },
      {
        title: 'Project Alpha confirms 50 million dollar hack losses',
        url: 'https://news-one.example.com/project-alpha-hack-report',
        domain: 'news-one.example.com',
        snippet: 'Project Alpha confirmed a 50 million dollar hack loss yesterday in an official incident update.',
        score: 0.77,
      },
      {
        title: 'Independent timeline for Project Alpha incident',
        url: 'https://security.example.net/project-alpha-timeline',
        domain: 'security.example.net',
        snippet: 'A security researcher published a Project Alpha timeline and related hack context after the incident.',
        score: 0.72,
      },
    ],
  });

  assert.equal(room.evidences.length, 3);
  assert.equal(room.evidenceQualityProfile.duplicateCount, 1);
  assert.equal(room.evidences[1].clusterId, room.evidences[0].clusterId);
  assert.equal(room.evidences[1].duplicateOf, 'ev_001');
});

test('independentDomainCount is not inflated by semantic duplicate domains', () => {
  const room = buildEvidenceRoomFromRaw({
    claim,
    queryLog,
    rawEvidences: [
      {
        title: 'Project Alpha confirms 50 million dollar hack loss',
        url: 'https://official.example.org/project-alpha-hack',
        domain: 'official.example.org',
        snippet: 'Project Alpha confirmed a 50 million dollar hack loss yesterday in an official incident update.',
        score: 0.98,
      },
      {
        title: 'Project Alpha confirms 50 million dollar hack losses',
        url: 'https://mirror.example.com/project-alpha-hack-report',
        domain: 'mirror.example.com',
        snippet: 'Project Alpha confirmed a 50 million dollar hack loss yesterday in an official incident update.',
        score: 0.76,
      },
      {
        title: 'Project Alpha exploit on-chain review',
        url: 'https://etherscan.io/address/project-alpha',
        domain: 'etherscan.io',
        snippet: 'On-chain data gives Project Alpha hack context and confirms related exploit transactions.',
        score: 0.71,
      },
    ],
  });

  assert.equal(new Set(room.evidences.map((evidence) => evidence.domain)).size, 3);
  assert.equal(room.evidenceQualityProfile.independentDomainCount, 2);
});
