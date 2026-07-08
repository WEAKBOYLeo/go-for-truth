import { hashObject } from '../audit/hash.js';
import { createSequenceId } from '../utils/ids.js';
import { buildRuleBasedChallenges } from '../challenge/generateChallenges.js';
import { runMetaVerdict, clampScore, normalizeEvidenceIds } from './metaVerdict.js';

export function buildV3Participants(config, warnings = []) {
  const models = [
    { label: 'judge_a', model: config.gonka.modelA || config.gonka.modelVerifierA || config.gonka.defaultModel, realIdentity: true },
    { label: 'judge_b', model: config.gonka.modelB || config.gonka.modelVerifierB || config.gonka.defaultModel, realIdentity: true },
    { label: 'judge_c', model: config.gonka.modelC || config.gonka.modelAggregator || config.gonka.defaultModel, realIdentity: true },
  ];
  const unique = new Set(models.map((item) => item.model).filter(Boolean));
  if (unique.size < 3) {
    models[2] = { ...models[2], label: 'judge_c_simulated', realIdentity: false, simulationNote: 'Third V3 identity reuses an available model with an independent clean prompt.' };
    warnings.push('V3 model identity degraded: fewer than three distinct Gonka model names configured; judge_c is marked as simulated identity.');
  }
  return models;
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
}) {
  const params = config.v3 || {};
  const selfThreshold = params.selfVetoThreshold ?? 58;
  const juryThreshold = params.juryAdmissionThreshold ?? 62;
  const maxCycles = params.maxChallengeCycles ?? 2;
  const requiredSaturationCycles = Math.max(1, params.requiredSaturationCycles ?? 1);
  const maxAttempts = Math.max(participants.length, maxCycles * participants.length);
  const entries = [];
  const rejections = [];
  const metaVerdicts = [];
  const convergenceTraceV3 = {
    claimId: claim.id,
    rounds: [],
    saturationReached: false,
    stoppedByHardCap: false,
    requiredSaturationCycles,
  };

  let attemptsInCycle = 0;
  let admissionsInCycle = 0;
  let consecutiveSaturatedCycles = 0;
  let attempt = 0;
  let room = evidenceRoom;

  while (attempt < maxAttempts) {
    const challenger = participants[attempt % participants.length];
    const jurors = participants.filter((participant) => participant.label !== challenger.label).slice(0, 2);
    const existingForPrompt = [...existingIndictments, ...entries];
    const challengeVerdict = await runMetaVerdict({
      role: 'challenger',
      modelIdentity: challenger,
      claim,
      evidenceRoom: room,
      pendingItem: {
        type: 'challenge_generation',
        instruction: 'Raise one new atomic challenge against this claim. Avoid substantially repeating existing indictment entries.',
        existingIndictments: summarizeIndictments(existingForPrompt),
        modelConsensus,
      },
      modelProvider,
      traces,
      searchProvider,
      budget: { maxSearchCalls: params.maxSearchCallsPerMetaVerdict ?? 1 },
      warnings,
    });
    room = challengeVerdict.evidenceRoom;
    metaVerdicts.push(challengeVerdict.record);

    const candidate = normalizeChallengeCandidate(challengeVerdict, claim, room);
    let outcome = 'self_vetoed';
    let entryId;

    if (candidate.challengerSelfScore < selfThreshold) {
      rejections.push(buildRejection({ claim, attempt, challenger, candidate, rejectionType: 'self_vetoed', reason: `challenger self score ${candidate.challengerSelfScore} < ${selfThreshold}` }));
    } else {
      const juryResults = [];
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
            existingIndictments: summarizeIndictments(existingForPrompt),
          },
          modelProvider,
          traces,
          searchProvider,
          budget: { maxSearchCalls: params.maxSearchCallsPerMetaVerdict ?? 1 },
          warnings,
        });
        room = juryVerdict.evidenceRoom;
        metaVerdicts.push(juryVerdict.record);
        juryResults.push(normalizeJuryResult(juryVerdict, room));
      }

      const duplicate = juryResults.find((result) => result.isDuplicate);
      if (duplicate) {
        outcome = 'duplicate_rejected';
        rejections.push(buildRejection({ claim, attempt, challenger, candidate, rejectionType: 'duplicate_rejected', reason: duplicate.reasonClaim, duplicateOfEntryId: duplicate.duplicateOfEntryId }));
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
            admittedAt: new Date().toISOString(),
          };
          entry.hash = hashObject(entry);
          entries.push(entry);
          admissionsInCycle += 1;
        } else {
          outcome = 'jury_rejected';
          rejections.push(buildRejection({ claim, attempt, challenger, candidate, rejectionType: 'jury_rejected', reason: `jury average score ${jurorAvgScore} < ${juryThreshold}` }));
        }
      }
    }

    convergenceTraceV3.rounds.push({ round: attempt, challengerModel: challenger.label, outcome, entryId });

    attemptsInCycle += 1;
    attempt += 1;
    if (attemptsInCycle >= participants.length) {
      if (admissionsInCycle === 0) {
        consecutiveSaturatedCycles += 1;
        if (consecutiveSaturatedCycles >= requiredSaturationCycles) {
          convergenceTraceV3.saturationReached = true;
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
    convergenceTraceV3.stoppedByHardCap = true;
    warnings.push(`V3 challenge loop for ${claim.id} stopped by hard cap before saturation.`);
  }

  const indictmentRoom = buildIndictmentRoom({ claim, entries, rejections, metaVerdicts, convergenceTraceV3 });
  return { evidenceRoom: room, indictmentRoom, convergenceTraceV3 };
}

function normalizeChallengeCandidate(verdict, claim, evidenceRoom) {
  const raw = verdict.json || {};
  const fallback = buildRuleBasedChallenges(claim, evidenceRoom)[0];
  return {
    challengeText: String(raw.challengeText || raw.reasonClaim || verdict.record.reasonClaim || fallback?.text || 'Evidence is insufficient to establish this claim.').trim(),
    challengerSelfScore: clampScore(raw.confidenceScore ?? raw.score ?? verdict.record.confidenceScore, 50),
    citedEvidenceIds: normalizeEvidenceIds(raw.citedEvidenceIds || fallback?.citedEvidenceIds, evidenceRoom, 8),
  };
}

function normalizeJuryResult(verdict, evidenceRoom) {
  const raw = verdict.json || {};
  return {
    confidenceScore: clampScore(raw.confidenceScore ?? raw.score ?? verdict.record.confidenceScore, 50),
    reasonClaim: String(raw.reasonClaim || raw.reasoning || verdict.record.reasonClaim || '').trim(),
    isDuplicate: Boolean(raw.isDuplicate || raw.duplicate === true),
    duplicateOfEntryId: raw.duplicateOfEntryId ? String(raw.duplicateOfEntryId) : undefined,
    citedEvidenceIds: normalizeEvidenceIds(raw.citedEvidenceIds, evidenceRoom, 8),
  };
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

function summarizeIndictments(entries) {
  return entries.map((entry) => ({ id: entry.id, claimId: entry.claimId, challengeText: entry.challengeText, jurorAvgScore: entry.jurorAvgScore })).slice(-12);
}
