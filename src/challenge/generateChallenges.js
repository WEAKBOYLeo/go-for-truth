import { hashObject } from '../audit/hash.js';
import { createSequenceId } from '../utils/ids.js';
import { planFollowUpQueries } from '../query/planQueries.js';
import { challengePrompt, promptMetadata, systemPrompt } from '../gonka/prompts.js';

const FAILURE_MODES = new Set(['time', 'number', 'source', 'quote', 'causal', 'semantic', 'identity', 'other']);
const TARGET_FIELDS = new Set(['subject', 'time', 'location', 'quantity', 'quote', 'causal_link', 'source', 'overall']);

export async function generateChallenges(claim, evidenceRoom, modelProvider, traces, warnings) {
  const result = await modelProvider.completeJson({
    role: 'challenger', stage: 'verifier_and_challenge', claimId: claim.id,
    messages: [
      { role: 'system', content: systemPrompt('challenger') },
      { role: 'user', content: challengePrompt(claim, evidenceRoom) },
    ],
  });
  const { json, trace } = result;
  traces.push(...(result.traces || [trace]));

  const rawChallenges = Array.isArray(json.challenges) ? json.challenges : [];
  const modelChallenges = rawChallenges.slice(0, 3).map((challenge, index) => normalizeChallenge({
    challenge,
    index,
    claim,
    evidenceRoom,
    raisedBy: trace.model || 'unknown-model',
    source: 'model',
    prompt: promptMetadata('challenger'),
  }));

  if (modelChallenges.length > 0) return modelChallenges;

  const ruleChallenges = buildRuleBasedChallenges(claim, evidenceRoom);
  if (ruleChallenges.length === 0) {
    warnings.push(`No challenge generated for ${claim.id}.`);
    return [];
  }

  warnings.push(`Model returned no challenge for ${claim.id}; generated ${ruleChallenges.length} rule-based challenge(s) from Evidence Room signals.`);
  return ruleChallenges.map((challenge, index) => normalizeChallenge({
    challenge,
    index,
    claim,
    evidenceRoom,
    raisedBy: 'rule-based-challenger',
    source: challenge.source || 'rule',
  }));
}

export function buildRuleBasedChallenges(claim, evidenceRoom) {
  const challenges = [];
  const evidences = evidenceRoom.evidences || [];
  const refuting = evidences.filter((evidence) => evidence.relation === 'refutes');
  const supporting = evidences.filter((evidence) => evidence.relation === 'supports');
  const primary = evidences.filter((evidence) => evidence.sourceTier === 'primary');
  const domains = new Set(evidences.map((evidence) => evidence.domain).filter(Boolean));

  if (evidences.length === 0) {
    challenges.push({
      text: 'Evidence Room 没有收集到可引用证据，claim 目前无法被外部材料支持或反驳。',
      failureMode: 'source',
      targetField: 'source',
      severity: 0.8,
      plausibility: 0.8,
      evidenceGap: 1,
      requiredEvidence: ['至少一个可访问的外部来源', '原始公告、权威报道或可验证数据'],
      citedEvidenceIds: [],
      source: 'query_gap',
    });
    return challenges;
  }

  if (refuting.length > 0) {
    challenges.push({
      text: 'Evidence Room 中存在疑似反驳、澄清或修正 claim 的证据，需要优先核对 claim 是否被夸大、误传或细节错误。',
      failureMode: 'source',
      targetField: inferTargetField(claim, 'source'),
      severity: 0.82,
      plausibility: 0.78,
      evidenceGap: 0.42,
      requiredEvidence: ['核对 refutes 证据的原文上下文', '寻找原始来源确认冲突点'],
      citedEvidenceIds: refuting.slice(0, 3).map((evidence) => evidence.id),
      source: 'evidence_conflict',
    });
  }

  if (primary.length === 0) {
    challenges.push({
      text: '当前证据缺少明确一手来源，claim 的关键事实仍可能依赖二手转述。',
      failureMode: 'source',
      targetField: 'source',
      severity: 0.68,
      plausibility: 0.66,
      evidenceGap: 0.74,
      requiredEvidence: ['官方公告', '原始数据', '当事方声明或权威一手记录'],
      citedEvidenceIds: evidences.slice(0, 3).map((evidence) => evidence.id),
      source: 'query_gap',
    });
  }

  if (supporting.length === 0) {
    challenges.push({
      text: '当前 Evidence Room 没有明确支持 claim 的证据，已有材料更多是上下文或未知关系。',
      failureMode: 'source',
      targetField: inferTargetField(claim, 'overall'),
      severity: 0.7,
      plausibility: 0.72,
      evidenceGap: 0.78,
      requiredEvidence: ['直接支持 claim 核心事实的来源', '能对应时间、金额、主体的证据'],
      citedEvidenceIds: evidences.slice(0, 3).map((evidence) => evidence.id),
      source: 'query_gap',
    });
  }

  if (domains.size <= 1 && evidences.length > 1) {
    challenges.push({
      text: '证据来源域名过于集中，可能存在同源传播或循环引用风险。',
      failureMode: 'source',
      targetField: 'source',
      severity: 0.58,
      plausibility: 0.62,
      evidenceGap: 0.7,
      requiredEvidence: ['来自不同机构或独立域名的补充来源'],
      citedEvidenceIds: evidences.slice(0, 3).map((evidence) => evidence.id),
      source: 'query_gap',
    });
  }

  return challenges.slice(0, 3);
}

function normalizeChallenge({ challenge, index, claim, evidenceRoom, raisedBy, source, prompt }) {
  const severity = clamp01(challenge.severity ?? 0.5);
  const plausibility = clamp01(challenge.plausibility ?? 0.5);
  const evidenceGap = clamp01(challenge.evidenceGap ?? 0.5);
  const failureMode = FAILURE_MODES.has(challenge.failureMode) ? challenge.failureMode : 'other';
  const targetField = TARGET_FIELDS.has(challenge.targetField) ? challenge.targetField : inferTargetField(claim, failureMode);
  const citedEvidenceIds = normalizeEvidenceIds(challenge.citedEvidenceIds, evidenceRoom);
  const score = Number(((severity + plausibility + evidenceGap) / 3).toFixed(3));
  const base = {
    id: createSequenceId('ch', index),
    claimId: claim.id,
    raisedBy,
    source,
    round: challenge.round ?? 0,
    text: String(challenge.text || 'Evidence gap requires further review.').trim(),
    failureMode,
    targetField,
    hypothesisIfFalse: String(challenge.hypothesisIfFalse || buildHypothesisIfFalse(claim, targetField)).trim(),
    evidenceAssessment: String(challenge.evidenceAssessment || buildEvidenceAssessment(evidenceRoom, citedEvidenceIds)).trim(),
    severity,
    plausibility,
    evidenceGap,
    score,
    impactOnScore: Number((score * 0.18).toFixed(3)),
    requiredEvidence: Array.isArray(challenge.requiredEvidence) ? challenge.requiredEvidence.map(String).slice(0, 5) : [],
    citedEvidenceIds,
    status: 'open',
    prompt,
  };
  const followUpPlan = planFollowUpQueries(claim, base, evidenceRoom, { maxQueries: 2 });
  const withFollowUp = { ...base, followUpQueries: followUpPlan.queries };
  return { ...withFollowUp, hash: hashObject(withFollowUp) };
}

function inferTargetField(claim, fallback) {
  if (claim.category === 'number') return 'quantity';
  if (claim.category === 'quote') return 'quote';
  if (claim.category === 'causal') return 'causal_link';
  if (claim.timeScope || /昨天|今天|去年|今年|\d{4}|月|日|yesterday|today/i.test(claim.text || '')) return 'time';
  if (fallback === 'source') return 'source';
  return 'overall';
}

function buildHypothesisIfFalse(claim, targetField) {
  return `If this challenge is valid, the ${targetField} aspect of claim "${claim.text}" may be unsupported, exaggerated, or contradicted by available evidence.`;
}

function buildEvidenceAssessment(evidenceRoom, citedEvidenceIds) {
  if (!evidenceRoom.evidences.length) return 'No evidence has been collected for this claim.';
  if (!citedEvidenceIds.length) return 'The challenge is based on an evidence gap rather than a cited evidence item.';
  const cited = citedEvidenceIds.map((id) => evidenceRoom.evidences.find((evidence) => evidence.id === id)).filter(Boolean);
  return cited.map((evidence) => `${evidence.id} is ${evidence.relation} with quality ${evidence.qualityScore ?? 'unknown'}`).join('; ');
}

function clamp01(value) {
  const numeric = Number(value);
  if (Number.isNaN(numeric)) return 0.5;
  return Math.max(0, Math.min(1, numeric));
}

function normalizeEvidenceIds(ids, evidenceRoom) {
  const citable = evidenceRoom.evidences.filter((evidence) => evidence.relevanceGate !== 'low_relevance');
  const available = new Set(citable.map((evidence) => evidence.id));
  const normalized = Array.isArray(ids) ? ids.map(String).filter((id) => available.has(id)) : [];
  if (normalized.length > 0) return normalized.slice(0, 5);
  return citable[0] ? [citable[0].id] : [];
}
