import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEvidenceRoomFromRaw } from '../src/evidence/evidenceRoom.js';

const claim = {
  id: 'claim_001',
  text: '爱勋爵岛竹节虫生活在加拉帕戈斯群岛',
  textZh: '爱勋爵岛竹节虫生活在加拉帕戈斯群岛',
  textEn: 'The Lord Howe Island stick insect lives in the Galapagos Islands',
  claimMode: 'stable_fact',
  knowledgeDomain: 'natural_history',
  entities: ['爱勋爵岛竹节虫', 'Lord Howe Island stick insect'],
};

const queryLog = [{ queryId: 'q_001', query: claim.textEn, type: 'direct', generatedFrom: 'test' }];

test('high Tavily score cannot admit unrelated noisy evidence', () => {
  const room = buildEvidenceRoomFromRaw({
    claim,
    queryLog,
    rawEvidences: [{
      title: 'Election claim declared false after recount',
      url: 'https://example.com/election',
      snippet: 'Officials denied a false election rumor and published the final vote count.',
      score: 0.99,
      queryId: 'q_001',
    }],
  });

  assert.equal(room.evidences.length, 0);
  assert.equal(room.quarantinedEvidence.length + room.rejectedEvidence.length, 1);
});

test('partial proper-name overlap and generic attack wording cannot create supporting evidence', () => {
  const room = buildEvidenceRoomFromRaw({
    claim: { ...claim, entities: [] },
    queryLog,
    rawEvidences: [{
      title: 'Encyclopedia primary-source archive',
      url: 'https://cdn.britannica.com/primary_source/gutenberg/unrelated.htm',
      snippet: 'A historical account mentions Howe while insects attack harvested nuts.',
      score: 0.99,
      queryId: 'q_001',
    }],
  });

  assert.equal(room.supportingEvidence.length, 0);
  assert.equal(room.evidences.length, 0);
  assert.equal(room.quarantinedEvidence.length + room.rejectedEvidence.length, 1);
  assert.equal(room.rejectedEvidence[0]?.isListingPage || room.quarantinedEvidence[0]?.isListingPage, true);
});

test('active evidence room admits only direct supporting or refuting evidence', () => {
  const room = buildEvidenceRoomFromRaw({
    claim,
    queryLog,
    rawEvidences: [
      {
        title: 'Lord Howe Island stick insect distribution',
        url: 'https://eol.org/pages/stick-insect',
        snippet: 'The Lord Howe Island stick insect is endemic to Lord Howe Island and survives on Balls Pyramid, not the Galapagos Islands.',
        score: 0.95,
        queryId: 'q_001',
      },
      {
        title: 'Lord Howe Island natural history background',
        url: 'https://example.org/background',
        snippet: 'Background analysis describes conservation work for the Lord Howe Island stick insect.',
        score: 0.75,
        queryId: 'q_001',
      },
    ],
  });

  assert.equal(room.refutingEvidence.length, 1);
  assert.equal(room.contextEvidence.length, 0);
  assert.equal(room.supportingEvidence.length, 0);
  assert.equal(room.evidences.length, 1);
  assert.equal(room.rejectedEvidenceCount, 1);
});
