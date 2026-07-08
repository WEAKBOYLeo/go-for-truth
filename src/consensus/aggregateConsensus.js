const VERDICT_ORDINAL = {
  refuted: 0,
  likely_refuted: 1,
  uncertain: 2,
  likely_supported: 3,
  supported: 4,
};

const VALID_VERDICTS = new Set(Object.keys(VERDICT_ORDINAL));

export function aggregateConsensus(claimId, verifierResults = []) {
  const normalized = verifierResults.map(normalizeVerifierResult);
  const [left, right] = normalized;
  const verdictDistance = left && right ? Math.abs(VERDICT_ORDINAL[left.verdict] - VERDICT_ORDINAL[right.verdict]) : 0;
  const maxScoreGap = left && right ? Math.abs(left.score - right.score) : 0;
  const agreementLevel = determineAgreementLevel(verdictDistance, maxScoreGap, normalized.length);
  const consensusScore = calculateConsensusScore(normalized, agreementLevel);

  return {
    claimId,
    verifierResults: normalized,
    agreementLevel,
    maxScoreGap,
    verdictDistance,
    consensusScore,
    consensusNote: buildConsensusNote({ agreementLevel, normalized, maxScoreGap, verdictDistance }),
  };
}

export function determineAgreementLevel(verdictDistance, maxScoreGap, resultCount = 2) {
  if (resultCount < 2) return 'low';
  if (verdictDistance === 0 && maxScoreGap <= 15) return 'high';
  if (verdictDistance <= 1 && maxScoreGap <= 30) return 'medium';
  if (verdictDistance === 2) return 'low';
  return 'disputed';
}

function normalizeVerifierResult(result) {
  const verdict = VALID_VERDICTS.has(result.verdict) ? result.verdict : 'uncertain';
  return {
    role: result.role,
    provider: result.provider || 'unknown',
    model: result.model || 'unknown-model',
    verdict,
    score: clampScore(result.score),
    confidence: clamp01(result.confidence ?? 0.5),
    reasoning: String(result.reasoning || '').trim(),
    citedEvidenceIds: Array.isArray(result.citedEvidenceIds) ? result.citedEvidenceIds.map(String).slice(0, 8) : [],
    gonkaRequestId: result.gonkaRequestId || result.requestId || '',
    shardId: result.shardId || '',
    fallback: Boolean(result.fallback),
  };
}

function calculateConsensusScore(results, agreementLevel) {
  if (results.length === 0) return 50;
  const totalConfidence = results.reduce((sum, result) => sum + Math.max(0.05, result.confidence), 0);
  const weighted = results.reduce((sum, result) => sum + result.score * Math.max(0.05, result.confidence), 0) / totalConfidence;
  if (agreementLevel === 'disputed') return Math.round(50 + (weighted - 50) * 0.35);
  if (agreementLevel === 'low') return Math.round(50 + (weighted - 50) * 0.7);
  return Math.round(weighted);
}

function buildConsensusNote({ agreementLevel, normalized, maxScoreGap, verdictDistance }) {
  if (normalized.length < 2) return 'Only one verifier result was available; consensus is degraded and should be manually reviewed.';
  const label = normalized.map((result) => `${result.model}: ${result.verdict}/${result.score}`).join(' vs ');
  if (agreementLevel === 'high') return `Independent verifiers strongly agree (${label}).`;
  if (agreementLevel === 'medium') return `Independent verifiers broadly agree, with limited score/verdict distance (${label}).`;
  if (agreementLevel === 'low') return `Independent verifiers show material uncertainty (distance=${verdictDistance}, gap=${maxScoreGap}; ${label}).`;
  return `Different vendor models reached directionally conflicting conclusions (distance=${verdictDistance}, gap=${maxScoreGap}; ${label}); the system treats this disagreement as evidence of uncertainty rather than forcing a binary verdict.`;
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
