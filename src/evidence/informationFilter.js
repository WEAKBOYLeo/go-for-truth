import { informationScreeningPrompt, systemPrompt } from '../gonka/prompts.js';

const RELATIONS = new Map([
  ['support', 'supports'],
  ['supports', 'supports'],
  ['supported', 'supports'],
  ['refute', 'refutes'],
  ['refutes', 'refutes'],
  ['refuted', 'refutes'],
  ['oppose', 'refutes'],
  ['opposes', 'refutes'],
]);

export async function screenEvidenceCandidates({
  claim,
  candidates = [],
  limit,
  modelProvider,
  traces = [],
  warnings = [],
  stage = 'information_screening',
  screeningType = 'initial',
  hypothesis,
  queryReason,
  expectedEvidence,
}) {
  const maxSelections = Math.max(0, Math.min(Number(limit) || 0, candidates.length));
  const normalizedCandidates = candidates.map((candidate, index) => ({
    ...candidate,
    candidateId: candidate.candidateId || `candidate_${String(index + 1).padStart(3, '0')}`,
  }));

  const screeningContext = { hypothesis, queryReason, expectedEvidence };
  if (!normalizedCandidates.length || maxSelections === 0) {
    return {
      selected: [],
      rejected: normalizedCandidates.map((candidate) => reject(candidate, 'No selection capacity.')),
      screening: emptyScreening(screeningType, maxSelections, normalizedCandidates.length, screeningContext),
    };
  }
  if (!modelProvider?.completeJson) {
    const warning = `Information screening skipped for ${claim.id}: model provider is unavailable.`;
    if (!warnings.includes(warning)) warnings.push(warning);
    return {
      selected: [],
      rejected: normalizedCandidates.map((candidate) => reject(candidate, 'Information screening model unavailable.')),
      screening: emptyScreening(screeningType, maxSelections, normalizedCandidates.length, screeningContext),
    };
  }

  const result = await modelProvider.completeJson({
    role: 'information_screener',
    stage,
    claimId: claim.id,
    messages: [
      { role: 'system', content: systemPrompt('information_screener') },
      { role: 'user', content: informationScreeningPrompt({ claim, candidates: normalizedCandidates, maxSelections, screeningType, hypothesis, queryReason, expectedEvidence }) },
    ],
  });
  traces.push(...(result.traces || [result.trace]).filter(Boolean));

  const selectedById = new Map();
  const available = new Map(normalizedCandidates.map((candidate) => [candidate.candidateId, candidate]));
  for (const item of Array.isArray(result.json?.selected) ? result.json.selected : []) {
    const candidateId = String(item?.candidateId || item?.id || '');
    const candidate = available.get(candidateId);
    const relation = normalizeRelation(item?.relation);
    if (!candidate || !relation || selectedById.has(candidateId) || selectedById.size >= maxSelections) continue;
    selectedById.set(candidateId, {
      ...candidate,
      relation,
      relationScore: clamp01(item.confidence ?? item.relevanceScore ?? 0.8),
      selectionReason: String(item.reason || item.reasoning || '').trim() || 'Selected by information screening model.',
      screeningType,
      relevanceGate: 'model_selected',
      relevanceScore: clamp01(item.relevanceScore ?? item.confidence ?? 0.8),
      relevanceSignals: { modelSelected: true, screeningType },
    });
  }

  const rejectedReasonById = new Map((Array.isArray(result.json?.rejected) ? result.json.rejected : []).map((item) => [
    String(item?.candidateId || item?.id || ''),
    String(item?.reason || item?.reasoning || '').trim(),
  ]));
  const selected = [...selectedById.values()];
  const rejected = normalizedCandidates
    .filter((candidate) => !selectedById.has(candidate.candidateId))
    .map((candidate) => reject(candidate, rejectedReasonById.get(candidate.candidateId) || 'Not selected as direct support or refutation.'));

  return {
    selected,
    rejected,
    screening: {
      type: screeningType,
      model: result.trace?.model || result.traces?.[0]?.model || 'unknown-model',
      candidateCount: normalizedCandidates.length,
      selectionLimit: maxSelections,
      selectedCount: selected.length,
      rejectedCount: rejected.length,
      hypothesis: hypothesis || null,
      queryReason: queryReason || null,
      expectedEvidence: expectedEvidence || null,
      requestId: result.trace?.requestId || result.traces?.[0]?.requestId || null,
      stepId: result.trace?.stepId || result.traces?.[0]?.stepId || null,
    },
  };
}

function normalizeRelation(value) {
  return RELATIONS.get(String(value || '').toLowerCase()) || null;
}

function reject(candidate, reason) {
  return { ...candidate, rejectionReason: reason, relevanceGate: 'model_rejected' };
}

function emptyScreening(type, selectionLimit, candidateCount = 0, context = {}) {
  return {
    type,
    model: null,
    candidateCount,
    selectionLimit,
    selectedCount: 0,
    rejectedCount: candidateCount,
    hypothesis: context.hypothesis || null,
    queryReason: context.queryReason || null,
    expectedEvidence: context.expectedEvidence || null,
    requestId: null,
    stepId: null,
  };
}

function clamp01(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.min(1, numeric)) : 0.8;
}
