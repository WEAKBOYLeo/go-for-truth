import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEvidenceRoomFromRaw } from '../src/evidence/evidenceRoom.js';
import { runV3ChallengeJuryLoop } from '../src/v3/adversarialProtocol.js';

const claim = { id: 'claim_001', text: '某项目损失5000万美元', category: 'number', importance: 'high' };
const participants = [
  { label: 'judge_a', model: 'model-a', realIdentity: true },
  { label: 'judge_b', model: 'model-b', realIdentity: true },
  { label: 'judge_c', model: 'model-c', realIdentity: true },
];

function emptyRoom() {
  return buildEvidenceRoomFromRaw({ claim, rawEvidences: [], queryLog: [] });
}

function createProvider(challengerJson) {
  let challengerCalls = 0;
  let allCalls = 0;
  return {
    get challengerCalls() { return challengerCalls; },
    async completeJson({ role, model }) {
      allCalls += 1;
      const trace = { stepId: `step_${allCalls}`, requestId: `req_${allCalls}`, model, status: 'ok' };
      if (role === 'v3_challenger') {
        challengerCalls += 1;
        return { json: challengerJson(challengerCalls), trace };
      }
      if (role === 'v3_juror') {
        return { json: { confidenceScore: 80, challengeValidityScore: 80, isDuplicate: false, reasonClaim: '该质疑具有独立事实风险。', citedEvidenceIds: [] }, trace };
      }
      throw new Error(`Unexpected role: ${role}`);
    },
  };
}

function createSearchProvider() {
  let calls = 0;
  return {
    get calls() { return calls; },
    async search(query) {
      calls += 1;
      return {
        status: 'ok', provider: 'test', latencyMs: 1,
        results: [{ url: `https://example.com/evidence-${calls}`, title: `项目损失证据 ${calls}`, snippet: `某项目损失5000万美元，检索词：${query}`, score: 0.9 }],
      };
    },
  };
}

function config(overrides) {
  return {
    v3: {
      selfVetoThreshold: 58,
      juryAdmissionThreshold: 62,
      maxChallengeCycles: 1,
      requiredSaturationCycles: 1,
      challengeSearchCycles: 0,
      maxSearchCallsPerChallenger: 0,
      ...overrides,
    },
  };
}

async function run({ provider, searchProvider = createSearchProvider(), v3, evidenceRoom = emptyRoom() }) {
  return runV3ChallengeJuryLoop({
    claim,
    evidenceRoom,
    modelConsensus: {},
    participants,
    modelProvider: provider,
    searchProvider,
    traces: [],
    warnings: [],
    config: config(v3),
    eventSink: { emit: async () => {} },
  });
}

test('fast runs one full three-seat challenge cycle without follow-up search', async () => {
  const provider = createProvider(() => ({ giveUp: true, confidenceScore: 0, challengeText: '', reasonClaim: '没有独立新质疑。', suggestedSearchQueries: ['不应执行'] }));
  const searchProvider = createSearchProvider();
  const result = await run({ provider, searchProvider, v3: { maxChallengeCycles: 1, challengeSearchCycles: 0, maxSearchCallsPerChallenger: 0 } });

  assert.equal(provider.challengerCalls, 3);
  assert.equal(searchProvider.calls, 0);
  assert.equal(result.convergenceTraceV3.rounds.length, 3);
  assert.equal(result.convergenceTraceV3.saturationReached, true);
  assert.deepEqual(result.convergenceTraceV3.rounds.map((item) => item.outcome), ['challenger_gave_up', 'challenger_gave_up', 'challenger_gave_up']);
});

test('medium searches once per challenger in cycle one and stops after a full empty cycle', async () => {
  const provider = createProvider((call) => call <= 3
    ? { giveUp: false, confidenceScore: 85, challengeText: `独立质疑 ${call}`, reasonClaim: `质疑依据 ${call}`, suggestedSearchQueries: [`项目损失 质疑 ${call}`] }
    : { giveUp: true, confidenceScore: 0, challengeText: '', reasonClaim: '已有罪证覆盖全部可疑点。', suggestedSearchQueries: [] });
  const searchProvider = createSearchProvider();
  const result = await run({ provider, searchProvider, v3: { maxChallengeCycles: 3, challengeSearchCycles: 1, maxSearchCallsPerChallenger: 1 } });

  assert.equal(provider.challengerCalls, 6);
  assert.equal(searchProvider.calls, 3);
  assert.equal(result.indictmentRoom.entries.length, 3);
  assert.equal(result.convergenceTraceV3.rounds.length, 6);
  assert.equal(result.convergenceTraceV3.saturationReached, true);
  assert.equal(result.convergenceTraceV3.stoppedByHardCap, false);
  assert.deepEqual([...new Set(result.convergenceTraceV3.rounds.map((item) => item.cycle))], [0, 1]);
});

test('admitted challenge records unaddressed strong-support obligations', async () => {
  const evidenceRoom = buildEvidenceRoomFromRaw({
    claim,
    queryLog: [{ queryId: 'q_001', query: claim.text, type: 'official' }],
    rawEvidences: [{
      title: '某项目官方确认损失5000万美元',
      url: 'https://example.gov.cn/project-loss',
      snippet: '某项目官方确认损失5000万美元。',
      score: 0.98,
      queryId: 'q_001',
    }],
  });
  const provider = createProvider(() => ({ giveUp: false, confidenceScore: 85, challengeText: '未回应支持证据的质疑', reasonClaim: '提出其他风险', targetEvidenceIds: [], falsificationStatus: 'unaddressed' }));
  const result = await run({ provider, evidenceRoom, v3: { maxChallengeCycles: 1 } });

  assert.ok(evidenceRoom.strongSupportObligations.length >= 1);
  assert.equal(result.indictmentRoom.entries[0].supportCoverage.coverageRatio, 0);
  assert.equal(result.indictmentRoom.entries[0].falsificationStatus, 'unaddressed');
});

test('forever mode stops at the ten-cycle safety cap while every cycle admits challenges', async () => {
  const provider = createProvider((call) => ({ giveUp: false, confidenceScore: 85, challengeText: `持续独立质疑 ${call}`, reasonClaim: `持续质疑依据 ${call}`, suggestedSearchQueries: [] }));
  const result = await run({ provider, v3: { maxChallengeCycles: 10, challengeSearchCycles: 10, maxSearchCallsPerChallenger: 0 } });

  assert.equal(provider.challengerCalls, 30);
  assert.equal(result.convergenceTraceV3.rounds.length, 30);
  assert.equal(result.indictmentRoom.entries.length, 30);
  assert.equal(result.convergenceTraceV3.saturationReached, false);
  assert.equal(result.convergenceTraceV3.stoppedByHardCap, false);
  assert.equal(result.convergenceTraceV3.stoppedByCycleLimit, true);
  assert.equal(result.convergenceTraceV3.stopReason, 'configured_cycle_limit_reached');
});
