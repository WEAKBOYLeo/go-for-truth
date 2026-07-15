import { hashObject } from '../audit/hash.js';
import { appendEvidenceFromQueries } from '../evidence/evidenceRoom.js';
import { createSequenceId } from '../utils/ids.js';
import { metaVerdictPrompt, promptMetadata, systemPrompt } from '../gonka/prompts.js';

export async function runMetaVerdict({
  role,
  modelIdentity,
  claim,
  evidenceRoom,
  pendingItem,
  modelProvider,
  traces,
  searchProvider,
  budget = {},
  warnings = [],
  eventSink,
  deferSearch = false,
}) {
  const snapshotHash = evidenceRoom.roomHash || hashObject(evidenceRoom);
  const selectedModel = modelIdentity?.model || undefined;
  const metadata = promptMetadata(role);
  const result = await modelProvider.completeJson({
    role: `v3_${role}`,
    stage: role === 'severity_assessor' ? 'severity' : role === 'final_aggregator' ? 'final_aggregation' : 'v3_challenge_jury',
    claimId: claim.id,
    model: selectedModel,
    messages: [
      { role: 'system', content: systemPrompt(role) },
      { role: 'user', content: metaVerdictPrompt({ claim, evidenceRoom, pendingItem, role, budget, modelIdentity }) },
    ],
  });
  const { json, trace } = result;
  traces.push(...(result.traces || [trace]));

  const queries = normalizeQueries(json.suggestedSearchQueries || json.searchQueries);
  const expansion = deferSearch
    ? { evidenceRoom, searchTrace: [], newEvidenceIds: [] }
    : await expandMetaVerdictEvidence({
      role,
      claim,
      evidenceRoom,
      queries,
      maxSearchCalls: budget.maxSearchCalls ?? 0,
      searchProvider,
      modelProvider,
      traces,
      warnings,
      eventSink,
      hypothesis: json.hypothesis || pendingItem?.challengeText || pendingItem?.instruction,
      queryReason: json.queryReason || json.reasonClaim || json.reasoning,
      expectedEvidence: json.expectedEvidence || pendingItem?.requiredEvidence,
    });
  const nextEvidenceRoom = expansion.evidenceRoom;
  const { searchTrace, newEvidenceIds } = expansion;

  const normalized = normalizeMetaVerdictJson(json);
  const record = {
    id: `mv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    role,
    modelIdentity: modelIdentity?.label || trace.model || 'unknown-model',
    claimAnchor: claim.text,
    evidenceRoomSnapshotHash: snapshotHash,
    pendingItemSummary: summarizePendingItem(pendingItem),
    prompt: metadata,
    confidenceScore: normalized.confidenceScore,
    reasonClaim: normalized.reasonClaim,
    searchTrace,
    newEvidenceIds,
    createdAt: new Date().toISOString(),
    rawOutput: normalized.rawOutput,
    traceId: trace.requestId || trace.responseId || '',
    requestId: trace.requestId || '',
    stepId: trace.stepId,
  };

  return { json: normalized.rawOutput, record, evidenceRoom: nextEvidenceRoom, suggestedSearchQueries: queries };
}

export async function expandMetaVerdictEvidence({ role, claim, evidenceRoom, queries, maxSearchCalls = 0, searchProvider, modelProvider, traces = [], warnings = [], eventSink, hypothesis, queryReason, expectedEvidence }) {
  const selectedQueries = normalizeQueries(queries).slice(0, maxSearchCalls);
  if (!selectedQueries.length || !searchProvider) return { evidenceRoom, searchTrace: [], newEvidenceIds: [] };

  const beforeUrls = new Set((evidenceRoom.evidences || []).map((item) => item.url));
  const followUpPlan = {
    challengeId: `${role}_${Date.now().toString(36)}`,
    maxSearchCalls,
    hypothesis: String(hypothesis || '').trim() || `${role} follow-up hypothesis`,
    queryReason: String(queryReason || '').trim() || `${role} requested evidence to test its pending hypothesis.`,
    expectedEvidence: Array.isArray(expectedEvidence) ? expectedEvidence.join('; ') : String(expectedEvidence || '').trim() || 'A direct source that supports or refutes the hypothesis.',
    queries: selectedQueries.map((query, index) => ({
      id: createSequenceId(`qv3_${role}`, index),
      query,
      type: 'v3_meta_verdict',
      generatedFrom: `v3_${role}`,
    })),
  };
  try {
    const nextEvidenceRoom = await appendEvidenceFromQueries(evidenceRoom, claim, followUpPlan, searchProvider, { modelProvider, traces, warnings, eventSink });
    const searchTrace = nextEvidenceRoom.queryLog.slice(-selectedQueries.length).map((item) => ({
      query: item.query,
      queryReason: item.queryReason,
      hypothesis: item.hypothesis,
      resultCount: item.resultCount || 0,
      selectedCount: item.selectedCount || 0,
      rejectedCount: item.rejectedCount || 0,
    }));
    const newEvidenceIds = (nextEvidenceRoom.evidences || []).filter((item) => !beforeUrls.has(item.url)).map((item) => item.id);
    return { evidenceRoom: nextEvidenceRoom, searchTrace, newEvidenceIds };
  } catch (error) {
    warnings.push(`V3 ${role} search expansion failed: ${error.message}`);
    return { evidenceRoom, searchTrace: [], newEvidenceIds: [] };
  }
}

export function normalizeMetaVerdictJson(json = {}) {
  return {
    confidenceScore: clampScore(json.confidenceScore ?? json.score ?? json.finalScore ?? json.severityScore),
    reasonClaim: String(json.reasonClaim || json.reasoning || json.summaryReasonClaim || json.challengeText || '').trim() || 'No atomic reason was returned.',
    rawOutput: json,
  };
}

export function clampScore(value, fallback = 50) {
  const numeric = Number(value);
  if (Number.isNaN(numeric)) return fallback;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}

export function normalizeEvidenceIds(ids, evidenceRoom, limit = 8) {
  const available = new Set((evidenceRoom.evidences || []).map((evidence) => evidence.id));
  return Array.isArray(ids) ? ids.map(String).filter((id) => available.has(id)).slice(0, limit) : [];
}

function normalizeQueries(value) {
  if (!Array.isArray(value)) return [];
  return value.map(String).map((query) => query.trim()).filter(Boolean);
}

function summarizePendingItem(pendingItem) {
  if (typeof pendingItem === 'string') return pendingItem.slice(0, 300);
  if (pendingItem?.type) return `${pendingItem.type}: ${String(pendingItem.instruction || pendingItem.challengeText || pendingItem.entry?.challengeText || '').slice(0, 260)}`;
  return JSON.stringify(pendingItem || {}).slice(0, 300);
}
