import { hashObject } from '../audit/hash.js';
import { createSequenceId } from '../utils/ids.js';
import { challengePrompt, systemPrompt } from '../gonka/prompts.js';

const FAILURE_MODES = new Set(['time', 'number', 'source', 'quote', 'causal', 'semantic', 'identity', 'other']);

export async function generateChallenges(claim, evidenceRoom, modelProvider, traces, warnings) {
  const { json, trace } = await modelProvider.completeJson({
    role: 'challenger',
    messages: [
      { role: 'system', content: systemPrompt() },
      { role: 'user', content: challengePrompt(claim, evidenceRoom) },
    ],
  });
  traces.push(trace);

  const rawChallenges = Array.isArray(json.challenges) ? json.challenges : [];
  const challenges = rawChallenges.slice(0, 3).map((challenge, index) => {
    const severity = clamp01(challenge.severity ?? 0.5);
    const plausibility = clamp01(challenge.plausibility ?? 0.5);
    const evidenceGap = clamp01(challenge.evidenceGap ?? 0.5);
    const base = {
      id: createSequenceId('ch', index),
      claimId: claim.id,
      raisedBy: trace.model || 'unknown-model',
      text: String(challenge.text || 'Evidence gap requires further review.').trim(),
      failureMode: FAILURE_MODES.has(challenge.failureMode) ? challenge.failureMode : 'other',
      severity,
      plausibility,
      evidenceGap,
      score: Number(((severity + plausibility + evidenceGap) / 3).toFixed(3)),
      requiredEvidence: Array.isArray(challenge.requiredEvidence) ? challenge.requiredEvidence.map(String).slice(0, 5) : [],
      citedEvidenceIds: normalizeEvidenceIds(challenge.citedEvidenceIds, evidenceRoom),
      status: 'open',
    };
    return { ...base, hash: hashObject(base) };
  });

  if (challenges.length === 0) warnings.push(`No challenge generated for ${claim.id}.`);
  return challenges;
}

function clamp01(value) {
  const numeric = Number(value);
  if (Number.isNaN(numeric)) return 0.5;
  return Math.max(0, Math.min(1, numeric));
}

function normalizeEvidenceIds(ids, evidenceRoom) {
  const available = new Set(evidenceRoom.evidences.map((evidence) => evidence.id));
  const normalized = Array.isArray(ids) ? ids.map(String).filter((id) => available.has(id)) : [];
  if (normalized.length > 0) return normalized.slice(0, 5);
  return evidenceRoom.evidences[0] ? [evidenceRoom.evidences[0].id] : [];
}
