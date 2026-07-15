export function calculateSupportStrength(evidence = {}) {
  const extractionConfidence = extractionScore(evidence.extraction?.status);
  return round3(
    clamp01(evidence.qualityScore) * 0.30
    + clamp01(evidence.relevanceScore) * 0.25
    + clamp01(evidence.relationScore) * 0.20
    + extractionConfidence * 0.15
    + clamp01(evidence.freshnessScore ?? 0.5) * 0.10,
  );
}

export function buildStrongSupportObligations(claim, evidences = [], threshold = 0.7) {
  const clusters = new Map();
  for (const evidence of evidences) {
    if (evidence.relation !== 'supports' || evidence.duplicateOf) continue;
    const supportStrength = calculateSupportStrength(evidence);
    if (supportStrength < threshold) continue;
    const clusterId = evidence.clusterId || evidence.id;
    const existing = clusters.get(clusterId);
    if (!existing || supportStrength > existing.supportStrength) {
      clusters.set(clusterId, {
        evidenceClusterId: clusterId,
        evidenceIds: [evidence.id],
        supportStrength,
        critical: supportStrength >= 0.85,
        supportedSlots: Object.keys(claim?.invariantSlots || {}),
        sourceType: evidence.sourceType,
        sourceTier: evidence.sourceTier,
        reputationTier: evidence.reputationTier,
      });
    }
  }
  return [...clusters.values()].sort((left, right) => right.supportStrength - left.supportStrength);
}

export function evaluateSupportCoverage(candidate = {}, obligations = []) {
  const requiredWeight = round3(obligations.reduce((sum, item) => sum + item.supportStrength, 0));
  if (requiredWeight === 0) return { requiredWeight: 0, addressedWeight: 0, coverageRatio: 1, unaddressedEvidenceIds: [] };
  const targets = new Set(candidate.targetEvidenceIds || []);
  const addressed = obligations.filter((item) => item.evidenceIds.some((id) => targets.has(id)));
  const addressedWeight = round3(addressed.reduce((sum, item) => sum + item.supportStrength, 0));
  return {
    requiredWeight,
    addressedWeight,
    coverageRatio: round3(Math.min(1, addressedWeight / requiredWeight)),
    unaddressedEvidenceIds: obligations.flatMap((item) => item.evidenceIds).filter((id) => !targets.has(id)),
  };
}

export function applySupportObligationPenalty({ rawSeverity, rawValidity, coverage, falsificationStatus }) {
  const coverageRatio = clamp01(coverage?.coverageRatio ?? 1);
  const severityMultiplier = round3(0.35 + 0.65 * coverageRatio);
  const adjustedSeverity = clampScore(round3(Number(rawSeverity || 0) * severityMultiplier));
  const adjustedValidity = falsificationStatus === 'survives'
    ? Math.min(45, clampScore(rawValidity))
    : clampScore(rawValidity);
  return {
    rawSeverity: clampScore(rawSeverity),
    rawValidity: clampScore(rawValidity),
    adjustedSeverity,
    adjustedValidity,
    severityMultiplier,
    supportCoverageRatio: coverageRatio,
    falsificationStatus: falsificationStatus || (coverageRatio < 1 ? 'unaddressed' : 'weakened'),
  };
}

function extractionScore(status) {
  if (['success', 'extracted', 'full_text'].includes(status)) return 1;
  if (status === 'snippet_only') return 0.65;
  return 0.4;
}

function clamp01(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.min(1, numeric)) : 0;
}

function clampScore(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.min(100, Math.round(numeric))) : 0;
}

function round3(value) {
  return Number(Number(value || 0).toFixed(3));
}
