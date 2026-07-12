import { aggregateConsensus } from './aggregateConsensus.js';
import { promptMetadata, systemPrompt, verifyPrompt } from '../gonka/prompts.js';

const VALID_VERDICTS = new Set(['supported', 'likely_supported', 'uncertain', 'likely_refuted', 'refuted']);

export async function runIndependentVerifiers(claim, evidenceRoom, modelProvider, traces, warnings = []) {
  const roles = ['verifier_a', 'verifier_b'];
  const results = await Promise.all(roles.map(async (role) => {
    const result = await modelProvider.completeJson({
      role, stage: 'verifier_and_challenge', claimId: claim.id,
      messages: [
        { role: 'system', content: systemPrompt(role) },
        { role: 'user', content: verifyPrompt(claim, evidenceRoom) },
      ],
    });
    const { json, trace } = result;
    traces.push(...(result.traces || [trace]));
    return normalizeVerifierResult({ role, json, trace, evidenceRoom, warnings, prompt: promptMetadata(role) });
  }));

  return aggregateConsensus(claim.id, results);
}

function normalizeVerifierResult({ role, json, trace, evidenceRoom, warnings, prompt }) {
  const verdict = VALID_VERDICTS.has(json.verdict) ? json.verdict : 'uncertain';
  const citedEvidenceIds = normalizeEvidenceIds(json.citedEvidenceIds, evidenceRoom);
  if (Array.isArray(json.citedEvidenceIds) && json.citedEvidenceIds.length > 0 && citedEvidenceIds.length === 0) {
    warnings.push(`${role} cited evidence IDs that are not in the Evidence Room; citations were dropped.`);
  }
  return {
    role,
    provider: trace.provider || 'gonka',
    model: trace.model || 'unknown-model',
    verdict,
    score: clampScore(json.score),
    confidence: clamp01(json.confidence ?? 0.5),
    reasoning: String(json.reasoning || '').trim() || 'No verifier reasoning was returned.',
    citedEvidenceIds,
    gonkaRequestId: trace.requestId || '',
    shardId: trace.shardId || '',
    fallback: Boolean(trace.fallback),
    prompt,
  };
}

function normalizeEvidenceIds(ids, evidenceRoom) {
  const available = new Set((evidenceRoom.evidences || []).map((evidence) => evidence.id));
  return Array.isArray(ids) ? ids.map(String).filter((id) => available.has(id)).slice(0, 8) : [];
}

function clampScore(value) {
  const numeric = Number(value);
  if (Number.isNaN(numeric)) return 50;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}

function clamp01(value) {
  const numeric = Number(value);
  if (Number.isNaN(numeric)) return 0.5;
  return Math.max(0, Math.min(1, numeric));
}
