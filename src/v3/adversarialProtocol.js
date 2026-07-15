import { hashObject } from '../audit/hash.js';
import { createSequenceId } from '../utils/ids.js';
import { buildRuleBasedChallenges } from '../challenge/generateChallenges.js';
import { buildStrongSupportObligations, evaluateSupportCoverage } from '../evidence/supportObligations.js';
import { runMetaVerdict, expandMetaVerdictEvidence, clampScore, normalizeEvidenceIds } from './metaVerdict.js';

export function buildV3Participants(config, _warnings = []) {
  const models = [
    { label: 'judge_a', model: config.gonka.modelA || config.gonka.modelVerifierA || config.gonka.defaultModel },
    { label: 'judge_b', model: config.gonka.modelB || config.gonka.modelVerifierB || config.gonka.defaultModel },
    { label: 'judge_c', model: config.gonka.modelC || config.gonka.modelAggregator || config.gonka.defaultModel },
  ];
  return uniqueParticipants(models);
}

function uniqueParticipants(participants) {
  const seen = new Set();
  return participants
    .filter((participant) => participant.model)
    .map((participant, index) => {
      const duplicateModel = seen.has(participant.model);
      seen.add(participant.model);
      return {
        ...participant,
        label: `judge_${String.fromCharCode(97 + index)}${duplicateModel ? '_simulated' : ''}`,
        realIdentity: !duplicateModel,
        independence: duplicateModel ? 'reused_model_clean_prompt' : 'unique_model',
        ...(duplicateModel ? { simulationNote: 'This seat reuses an available model with an independent clean prompt and separate request trace.' } : {}),
      };
    });
}

export async function runV3ChallengeJuryLoop({
  claim,
  evidenceRoom,
  modelConsensus,
  existingIndictments = [],
  participants,
  modelProvider,
  searchProvider,
  traces,
  warnings = [],
  config,
  eventSink,
}) {
  const params = config.v3 || {};
  const selfThreshold = params.selfVetoThreshold ?? 58;
  const juryThreshold = params.juryAdmissionThreshold ?? 62;
  const maxCycles = params.maxChallengeCycles ?? 3;
  const requiredSaturationCycles = Math.max(1, params.requiredSaturationCycles ?? 1);
  const challengeSearchCycles = Math.max(0, params.challengeSearchCycles ?? 0);
  const maxSearchCallsPerChallenger = Math.max(0, params.maxSearchCallsPerChallenger ?? 0);
  const maxAttempts = Math.max(participants.length, maxCycles * participants.length);
  const entries = [];
  const rejections = [];
  const metaVerdicts = [];
  const convergenceTraceV3 = {
    claimId: claim.id,
    rounds: [],
    saturationReached: false,
    stoppedByHardCap: false,
    stoppedByCycleLimit: false,
    stopReason: null,
    requiredSaturationCycles,
  };

  let attemptsInCycle = 0;
  let admissionsInCycle = 0;
  let consecutiveSaturatedCycles = 0;
  let attempt = 0;
  let room = evidenceRoom;

  while (attempt < maxAttempts) {
    const cycle = Math.floor(attempt / participants.length);
    const challenger = participants[attempt % participants.length];
    const jurors = participants.filter((participant) => participant.label !== challenger.label).slice(0, 2);
    const existingForPrompt = [...existingIndictments, ...entries];
    const supportObligations = room.strongSupportObligations || buildStrongSupportObligations(claim, room.supportingEvidence || room.evidences || []);
    await eventSink?.emit({ type: 'model.role_assigned', stage: 'v3_challenge_jury', claimId: claim.id, model: publicModel(challenger, 'challenger'), payload: { round: attempt, status: 'active' } });
    for (const juror of jurors) await eventSink?.emit({ type: 'model.role_assigned', stage: 'v3_challenge_jury', claimId: claim.id, model: publicModel(juror, 'juror'), payload: { round: attempt, status: 'waiting' } });
    await eventSink?.emit({ type: 'challenge.started', stage: 'v3_challenge_jury', claimId: claim.id, model: publicModel(challenger, 'challenger'), payload: { round: attempt } });
    const challengeVerdict = await runMetaVerdict({
      role: 'challenger',
      modelIdentity: challenger,
      claim,
      evidenceRoom: room,
      pendingItem: {
        type: 'challenge_generation',
        instruction: 'Raise one materially distinct atomic challenge. Do not repeat, paraphrase, narrow, broaden, or propose any point already covered by an existing indictment. If no independent new challenge remains, set giveUp=true and explicitly abandon this challenge turn.',
        existingIndictments: summarizeIndictments(existingForPrompt),
        requiredSupportTargets: supportObligations,
        modelConsensus,
      },
      modelProvider,
      traces,
      searchProvider,
      budget: { maxSearchCalls: 0 },
      warnings,
      eventSink,
      deferSearch: true,
    });
    room = challengeVerdict.evidenceRoom;
    metaVerdicts.push(challengeVerdict.record);

    const candidate = normalizeChallengeCandidate(challengeVerdict, claim, room, supportObligations);
    await eventSink?.emit({ type: 'challenge.proposed', stage: 'v3_challenge_jury', claimId: claim.id, model: publicModel(challenger, 'challenger'), payload: { round: attempt, cycle, ...candidate } });

    const allowedSearchCalls = !candidate.giveUp && cycle < challengeSearchCycles ? maxSearchCallsPerChallenger : 0;
    if (allowedSearchCalls > 0) {
      const expansion = await expandMetaVerdictEvidence({
        role: 'challenger',
        claim,
        evidenceRoom: room,
        queries: challengeVerdict.suggestedSearchQueries,
        maxSearchCalls: allowedSearchCalls,
        searchProvider,
        modelProvider,
        traces,
        warnings,
        eventSink,
        hypothesis: candidate.challengeText,
        queryReason: challengeVerdict.json?.queryReason || candidate.reasonClaim || candidate.challengeText,
        expectedEvidence: challengeVerdict.json?.expectedEvidence || `Direct evidence that tests: ${candidate.challengeText}`,
      });
      room = expansion.evidenceRoom;
      challengeVerdict.record.searchTrace.push(...expansion.searchTrace);
      challengeVerdict.record.newEvidenceIds.push(...expansion.newEvidenceIds);
      candidate.citedEvidenceIds = [...new Set([...candidate.citedEvidenceIds, ...expansion.newEvidenceIds])].slice(0, 8);
    }

    let outcome = candidate.giveUp ? 'challenger_gave_up' : 'self_vetoed';
    let entryId;

    if (candidate.giveUp) {
      const rejection = buildRejection({ claim, attempt, challenger, candidate, rejectionType: 'challenger_gave_up', reason: candidate.reasonClaim || 'No materially distinct challenge remains.' });
      rejections.push(rejection);
      await eventSink?.emit({ type: 'challenge.gave_up', stage: 'v3_challenge_jury', claimId: claim.id, model: publicModel(challenger, 'challenger'), payload: rejection });
    } else if (candidate.challengerSelfScore < selfThreshold) {
      const rejection = buildRejection({ claim, attempt, challenger, candidate, rejectionType: 'self_vetoed', reason: `challenger self score ${candidate.challengerSelfScore} < ${selfThreshold}` });
      rejections.push(rejection);
      await eventSink?.emit({ type: 'challenge.self_vetoed', stage: 'v3_challenge_jury', claimId: claim.id, model: publicModel(challenger, 'challenger'), payload: rejection });
    } else {
      const juryResults = [];
      await eventSink?.emit({ type: 'jury.started', stage: 'v3_challenge_jury', claimId: claim.id, payload: { round: attempt, jurors: jurors.map((juror) => publicModel(juror, 'juror')) } });
      for (const juror of jurors) {
        const juryVerdict = await runMetaVerdict({
          role: 'juror',
          modelIdentity: juror,
          claim,
          evidenceRoom: room,
          pendingItem: {
            type: 'challenge_jury',
            instruction: 'Judge whether the candidate challenge is valid and whether it duplicates existing indictment entries.',
            challengeText: candidate.challengeText,
            targetEvidenceIds: candidate.targetEvidenceIds,
            attackType: candidate.attackType,
            claimedFalsificationStatus: candidate.falsificationStatus,
            requiredSupportTargets: supportObligations,
            supportCoverage: candidate.supportCoverage,
            existingIndictments: summarizeIndictments(existingForPrompt),
          },
          modelProvider,
          traces,
          searchProvider,
          budget: { maxSearchCalls: 0 },
          warnings,
          eventSink,
        });
        room = juryVerdict.evidenceRoom;
        metaVerdicts.push(juryVerdict.record);
        const juryResult = normalizeJuryResult(juryVerdict, room);
        juryResults.push(juryResult);
        await eventSink?.emit({ type: 'jury.verdict', stage: 'v3_challenge_jury', claimId: claim.id, model: publicModel(juror, 'juror'), payload: { round: attempt, jurorIndex: juryResults.length - 1, ...juryResult, requestId: juryVerdict.record?.requestId } });
      }

      candidate.falsificationStatus = resolveSupportAttackStatus(candidate.falsificationStatus, juryResults);
      candidate.targetEvidenceIds = [...new Set([...candidate.targetEvidenceIds, ...juryResults.flatMap((result) => result.addressedSupportEvidenceIds)])];
      candidate.supportCoverage = evaluateSupportCoverage(candidate, supportObligations);

      const duplicate = juryResults.find((result) => result.isDuplicate);
      if (duplicate) {
        outcome = 'duplicate_rejected';
        const rejection = buildRejection({ claim, attempt, challenger, candidate, rejectionType: 'duplicate_rejected', reason: duplicate.reasonClaim, duplicateOfEntryId: duplicate.duplicateOfEntryId });
        rejections.push(rejection);
        await eventSink?.emit({ type: 'challenge.duplicate_rejected', stage: 'v3_challenge_jury', claimId: claim.id, model: publicModel(challenger, 'challenger'), payload: rejection });
      } else {
        const jurorAvgScore = Math.round(juryResults.reduce((sum, result) => sum + result.confidenceScore, 0) / Math.max(1, juryResults.length));
        if (jurorAvgScore >= juryThreshold) {
          outcome = 'admitted';
          entryId = createSequenceId('ind', existingIndictments.length + entries.length);
          const entry = {
            id: entryId,
            claimId: claim.id,
            round: attempt,
            challengerModel: challenger.label,
            challengeText: candidate.challengeText,
            challengerSelfScore: candidate.challengerSelfScore,
            jurorScores: [juryResults[0]?.confidenceScore ?? 50, juryResults[1]?.confidenceScore ?? 50],
            jurorAvgScore,
            citedEvidenceIds: [...new Set([...candidate.citedEvidenceIds, ...juryResults.flatMap((item) => item.citedEvidenceIds)])].slice(0, 8),
            targetEvidenceIds: candidate.targetEvidenceIds,
            attackType: candidate.attackType,
            falsificationStatus: candidate.falsificationStatus,
            supportObligations,
            supportCoverage: candidate.supportCoverage,
            admittedAt: new Date().toISOString(),
          };
          entry.hash = hashObject(entry);
          entries.push(entry);
          admissionsInCycle += 1;
          await eventSink?.emit({ type: 'challenge.admitted', stage: 'v3_challenge_jury', claimId: claim.id, model: publicModel(challenger, 'challenger'), payload: { entry: { ...entry, challengeValidityScore: Math.round((entry.challengerSelfScore + entry.jurorAvgScore) / 2) } } });
        } else {
          outcome = 'jury_rejected';
          const rejection = buildRejection({ claim, attempt, challenger, candidate, rejectionType: 'jury_rejected', reason: `jury average score ${jurorAvgScore} < ${juryThreshold}` });
          rejections.push(rejection);
          await eventSink?.emit({ type: 'challenge.jury_rejected', stage: 'v3_challenge_jury', claimId: claim.id, model: publicModel(challenger, 'challenger'), payload: rejection });
        }
      }
    }

    convergenceTraceV3.rounds.push({ round: attempt, cycle, challengerModel: challenger.label, outcome, entryId, searchCount: challengeVerdict.record.searchTrace.length, supportCoverageRatio: candidate.supportCoverage?.coverageRatio, falsificationStatus: candidate.falsificationStatus });

    attemptsInCycle += 1;
    attempt += 1;
    if (attemptsInCycle >= participants.length) {
      if (admissionsInCycle === 0) {
        consecutiveSaturatedCycles += 1;
        if (consecutiveSaturatedCycles >= requiredSaturationCycles) {
          convergenceTraceV3.saturationReached = true;
          convergenceTraceV3.stopReason = 'full_cycle_without_admission';
          await eventSink?.emit({ type: 'claim.converged', stage: 'v3_challenge_jury', claimId: claim.id, payload: { rounds: attempt, cycles: cycle + 1, saturationReached: true, stopReason: 'full_cycle_without_admission' } });
          break;
        }
      } else {
        consecutiveSaturatedCycles = 0;
      }
      attemptsInCycle = 0;
      admissionsInCycle = 0;
    }
  }

  if (!convergenceTraceV3.saturationReached && attempt >= maxAttempts) {
    convergenceTraceV3.stoppedByCycleLimit = true;
    convergenceTraceV3.stopReason = 'configured_cycle_limit_reached';
    await eventSink?.emit({ type: 'challenge.cycle_limit_reached', stage: 'v3_challenge_jury', claimId: claim.id, payload: { rounds: attempt, cycles: maxCycles, stoppedByCycleLimit: true, stopReason: 'configured_cycle_limit_reached' } });
  }

  const indictmentRoom = buildIndictmentRoom({ claim, entries, rejections, metaVerdicts, convergenceTraceV3 });
  return { evidenceRoom: room, indictmentRoom, convergenceTraceV3 };
}

function normalizeChallengeCandidate(verdict, claim, evidenceRoom, supportObligations = []) {
  const raw = verdict.json || {};
  const fallback = buildRuleBasedChallenges(claim, evidenceRoom)[0];
  const giveUp = raw.giveUp === true || raw.noNewChallenge === true || raw.abandonChallenge === true;
  const candidate = {
    giveUp,
    challengeText: String(raw.challengeText || raw.reasonClaim || verdict.record.reasonClaim || fallback?.text || 'No materially distinct challenge remains.').trim(),
    reasonClaim: String(raw.reasonClaim || verdict.record.reasonClaim || '').trim(),
    challengerSelfScore: giveUp ? 0 : clampScore(raw.confidenceScore ?? raw.score ?? verdict.record.confidenceScore, 50),
    citedEvidenceIds: normalizeEvidenceIds(raw.citedEvidenceIds || fallback?.citedEvidenceIds, evidenceRoom, 8),
    targetEvidenceIds: normalizeEvidenceIds(raw.targetEvidenceIds, evidenceRoom, 12),
    attackType: normalizeAttackType(raw.attackType),
    falsificationStatus: normalizeFalsificationStatus(raw.falsificationStatus),
  };
  candidate.supportCoverage = evaluateSupportCoverage(candidate, supportObligations);
  return candidate;
}

function normalizeJuryResult(verdict, evidenceRoom) {
  const raw = verdict.json || {};
  return {
    confidenceScore: clampScore(raw.confidenceScore ?? raw.score ?? verdict.record.confidenceScore, 50),
    reasonClaim: String(raw.reasonClaim || raw.reasoning || verdict.record.reasonClaim || '').trim(),
    isDuplicate: Boolean(raw.isDuplicate || raw.duplicate === true),
    duplicateOfEntryId: raw.duplicateOfEntryId ? String(raw.duplicateOfEntryId) : undefined,
    citedEvidenceIds: normalizeEvidenceIds(raw.citedEvidenceIds, evidenceRoom, 8),
    addressedSupportEvidenceIds: normalizeEvidenceIds(raw.addressedSupportEvidenceIds, evidenceRoom, 12),
    supportAttackAssessment: normalizeFalsificationStatus(raw.supportAttackAssessment, null),
  };
}

function normalizeAttackType(value) {
  const allowed = new Set(['provenance', 'relevance', 'semantic', 'time', 'scope', 'contradiction', 'independence', 'none']);
  return allowed.has(value) ? value : 'none';
}

function normalizeFalsificationStatus(value, fallback = 'unaddressed') {
  const allowed = new Set(['overturned', 'weakened', 'survives', 'unaddressed']);
  return allowed.has(value) ? value : fallback;
}

function resolveSupportAttackStatus(challengerStatus, juryResults) {
  const assessments = juryResults.map((result) => result.supportAttackAssessment).filter(Boolean);
  if (assessments.includes('survives')) return 'survives';
  if (assessments.length > 0 && assessments.every((status) => status === 'overturned')) return 'overturned';
  if (assessments.includes('weakened') || assessments.includes('overturned')) return 'weakened';
  return challengerStatus || 'unaddressed';
}

function buildRejection({ claim, attempt, challenger, candidate, rejectionType, reason, duplicateOfEntryId }) {
  return {
    claimId: claim.id,
    round: attempt,
    challengerModel: challenger.label,
    challengeText: candidate.challengeText,
    rejectionType,
    reason,
    duplicateOfEntryId,
    targetEvidenceIds: candidate.targetEvidenceIds,
    attackType: candidate.attackType,
    falsificationStatus: candidate.falsificationStatus,
    supportCoverage: candidate.supportCoverage,
  };
}

function buildIndictmentRoom({ claim, entries, rejections, metaVerdicts, convergenceTraceV3 }) {
  const withoutHash = {
    id: `indictment_${claim.id}`,
    claimId: claim.id,
    entries,
    rejections,
    metaVerdicts,
    convergenceTraceV3,
  };
  return { ...withoutHash, roomHash: hashObject(withoutHash) };
}

function publicModel(participant, role) {
  return {
    label: participant.label,
    providerId: participant.providerId,
    modelId: participant.modelId || participant.model,
    role,
    realIdentity: participant.realIdentity !== false,
  };
}

function summarizeIndictments(entries) {
  return entries.map((entry) => ({ id: entry.id, claimId: entry.claimId, challengeText: entry.challengeText, jurorAvgScore: entry.jurorAvgScore })).slice(-12);
}
