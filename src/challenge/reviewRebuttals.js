import { hashObject } from '../audit/hash.js';
import { createSequenceId } from '../utils/ids.js';
import { promptMetadata, rebuttalPrompt, systemPrompt } from '../gonka/prompts.js';

const POSITIONS = new Set(['dismiss', 'support', 'uncertain']);
const SUFFICIENCY = new Set(['sufficient', 'partial', 'insufficient']);
const STATUSES = new Set(['dismissed', 'upheld', 'unresolved']);

export async function reviewRebuttals(claim, challenges, evidenceRoom, modelProvider, traces, warnings) {
  const rebuttals = [];

  for (const challenge of challenges) {
    const result = await modelProvider.completeJson({
      role: 'rebutter', stage: 'rebuttals', claimId: claim.id,
      messages: [
        { role: 'system', content: systemPrompt('rebuttal_reviewer') },
        { role: 'user', content: rebuttalPrompt(claim, challenge, evidenceRoom) },
      ],
    });
    const { json, trace } = result;
    traces.push(...(result.traces || [trace]));

    const citedEvidenceIds = normalizeEvidenceIds(json.citedEvidenceIds, evidenceRoom);
    const evidenceSufficiency = inferEvidenceSufficiency({ json, challenge, evidenceRoom, citedEvidenceIds });
    const position = POSITIONS.has(json.position) ? json.position : inferPositionFromEvidence({ challenge, evidenceRoom, citedEvidenceIds });
    const confidence = clamp01(json.confidence ?? inferConfidence({ position, evidenceSufficiency, citedEvidenceIds }));
    const base = {
      id: createSequenceId('reb', rebuttals.length),
      challengeId: challenge.id,
      byModel: trace.model || 'unknown-model',
      position,
      reasoning: String(json.reasoning || buildFallbackReasoning({ position, evidenceSufficiency })).trim(),
      citedEvidenceIds,
      confidence,
      requestId: trace.requestId,
      evidenceSufficiency,
      missingEvidence: normalizeStringArray(json.missingEvidence || challenge.requiredEvidence).slice(0, 5),
      resolvedFields: normalizeStringArray(json.resolvedFields || [challenge.targetField]).filter(Boolean).slice(0, 5),
      remainingUncertainty: String(json.remainingUncertainty || inferRemainingUncertainty(evidenceSufficiency)).trim(),
      prompt: promptMetadata('rebuttal_reviewer'),
      recommendedStatus: STATUSES.has(json.recommendedStatus)
        ? json.recommendedStatus
        : inferRecommendedStatus({ position, confidence, evidenceSufficiency, citedEvidenceIds }),
    };
    rebuttals.push({ ...base, hash: hashObject(base) });
  }

  if (challenges.length > 0 && rebuttals.length === 0) warnings.push(`No rebuttal generated for ${claim.id}.`);
  return rebuttals;
}

export function inferRecommendedStatus({ position, confidence, evidenceSufficiency, citedEvidenceIds }) {
  if (evidenceSufficiency === 'insufficient' || citedEvidenceIds.length === 0) return 'unresolved';
  if (position === 'dismiss' && confidence >= 0.65 && evidenceSufficiency === 'sufficient') return 'dismissed';
  if (position === 'support' && confidence >= 0.55 && ['sufficient', 'partial'].includes(evidenceSufficiency)) return 'upheld';
  return 'unresolved';
}

function inferEvidenceSufficiency({ json, challenge, evidenceRoom, citedEvidenceIds }) {
  if (SUFFICIENCY.has(json.evidenceSufficiency)) return json.evidenceSufficiency;
  if (citedEvidenceIds.length === 0) return 'insufficient';
  const cited = citedEvidenceIds.map((id) => evidenceRoom.evidences.find((evidence) => evidence.id === id)).filter(Boolean);
  const hasHighQuality = cited.some((evidence) => (evidence.qualityScore || 0) >= 0.68);
  const hasRelevantRelation = cited.some((evidence) => ['supports', 'refutes'].includes(evidence.relation));
  if (hasHighQuality && hasRelevantRelation && challenge.score < 0.75) return 'sufficient';
  if (hasRelevantRelation || hasHighQuality) return 'partial';
  return 'insufficient';
}

function inferPositionFromEvidence({ challenge, evidenceRoom, citedEvidenceIds }) {
  const cited = citedEvidenceIds.map((id) => evidenceRoom.evidences.find((evidence) => evidence.id === id)).filter(Boolean);
  if (challenge.failureMode === 'source' && cited.some((evidence) => evidence.sourceTier === 'primary' && evidence.relation === 'supports')) return 'dismiss';
  if (cited.some((evidence) => evidence.relation === 'refutes')) return 'support';
  return 'uncertain';
}

function inferConfidence({ position, evidenceSufficiency, citedEvidenceIds }) {
  if (citedEvidenceIds.length === 0) return 0.35;
  if (evidenceSufficiency === 'sufficient') return position === 'uncertain' ? 0.55 : 0.72;
  if (evidenceSufficiency === 'partial') return 0.58;
  return 0.42;
}

function buildFallbackReasoning({ position, evidenceSufficiency }) {
  return `Rebuttal position is ${position}; cited evidence sufficiency is ${evidenceSufficiency}.`;
}

function inferRemainingUncertainty(evidenceSufficiency) {
  if (evidenceSufficiency === 'sufficient') return 'No major evidence sufficiency gap was detected by V1-refine rules.';
  if (evidenceSufficiency === 'partial') return 'The cited evidence partially addresses the challenge but does not fully resolve all required evidence.';
  return 'The cited evidence is insufficient or missing; the challenge remains unresolved.';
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

function normalizeStringArray(value) {
  if (!Array.isArray(value)) return [];
  return value.map(String).map((item) => item.trim()).filter(Boolean);
}
