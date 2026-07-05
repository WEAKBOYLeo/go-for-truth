import { hashObject } from '../audit/hash.js';
import { createSequenceId } from '../utils/ids.js';
import { rebuttalPrompt, systemPrompt } from '../gonka/prompts.js';

const POSITIONS = new Set(['dismiss', 'support', 'uncertain']);

export async function reviewRebuttals(claim, challenges, evidenceRoom, modelProvider, traces, warnings) {
  const rebuttals = [];

  for (const challenge of challenges) {
    const { json, trace } = await modelProvider.completeJson({
      role: 'rebutter',
      messages: [
        { role: 'system', content: systemPrompt() },
        { role: 'user', content: rebuttalPrompt(claim, challenge, evidenceRoom) },
      ],
    });
    traces.push(trace);

    const base = {
      id: createSequenceId('reb', rebuttals.length),
      challengeId: challenge.id,
      byModel: trace.model || 'unknown-model',
      position: POSITIONS.has(json.position) ? json.position : 'uncertain',
      reasoning: String(json.reasoning || 'No structured reasoning was returned.').trim(),
      citedEvidenceIds: normalizeEvidenceIds(json.citedEvidenceIds, evidenceRoom),
      confidence: clamp01(json.confidence ?? 0.5),
      requestId: trace.requestId,
    };
    rebuttals.push({ ...base, hash: hashObject(base) });
  }

  if (challenges.length > 0 && rebuttals.length === 0) warnings.push(`No rebuttal generated for ${claim.id}.`);
  return rebuttals;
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
