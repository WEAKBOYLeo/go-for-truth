import { getDomain } from '../utils/domain.js';

export function enrichEvidenceQuality(evidence) {
  const sourceTier = inferSourceTier(evidence);
  const freshnessScore = inferFreshnessScore(evidence.publishedAt || evidence.retrievedAt);
  const qualityScore = inferQualityScore({ ...evidence, sourceTier, freshnessScore });
  return {
    ...evidence,
    sourceTier,
    reputationTier: evidence.reputationTier || (['authority_media', 'authority_knowledge'].includes(evidence.sourceType) ? 'very_high' : 'standard'),
    freshnessScore,
    qualityScore,
    independenceKey: inferIndependenceKey(evidence),
    usedBy: evidence.usedBy || [],
  };
}

export function buildEvidenceQualityProfile(evidences = []) {
  const sourceTypeDistribution = {};
  for (const evidence of evidences) {
    sourceTypeDistribution[evidence.sourceType || 'unknown'] = (sourceTypeDistribution[evidence.sourceType || 'unknown'] || 0) + 1;
  }

  const supportCount = evidences.filter((evidence) => evidence.relation === 'supports').length;
  const refuteCount = evidences.filter((evidence) => evidence.relation === 'refutes').length;
  const contextCount = evidences.filter((evidence) => evidence.relation === 'context').length;
  const unknownCount = evidences.filter((evidence) => evidence.relation === 'unknown').length;
  const primarySourceCount = evidences.filter((evidence) => evidence.sourceTier === 'primary').length;
  const veryHighAuthorityMediaCount = evidences.filter((evidence) => ['authority_media', 'authority_knowledge'].includes(evidence.sourceType) && evidence.reputationTier === 'very_high').length;
  const independentDomainCount = new Set(
    evidences
      .filter((evidence) => !evidence.duplicateOf)
      .map((evidence) => evidence.clusterId || evidence.independenceKey || evidence.domain)
      .filter(Boolean),
  ).size;
  const averageQualityScore = average(evidences.map((evidence) => evidence.qualityScore || 0));
  const averageRelevanceScore = average(evidences.map((evidence) => evidence.relevanceScore ?? 1));
  const lowRelevanceCount = evidences.filter((evidence) => evidence.relevanceGate === 'low_relevance').length;
  const duplicateCount = evidences.filter((evidence) => evidence.duplicateOf).length;
  const conflictLevel = calculateConflictLevel({ supportCount, refuteCount, evidenceCount: evidences.length });

  return {
    evidenceCount: evidences.length,
    supportCount,
    refuteCount,
    contextCount,
    unknownCount,
    primarySourceCount,
    veryHighAuthorityMediaCount,
    independentDomainCount,
    duplicateCount,
    lowRelevanceCount,
    averageQualityScore,
    averageRelevanceScore,
    conflictLevel,
    freshnessSummary: summarizeFreshness(evidences),
    sourceTypeDistribution,
  };
}

export function inferSourceTier(evidence) {
  if (['official', 'onchain'].includes(evidence.sourceType)) return 'primary';
  if (['security', 'fact_check', 'media', 'authority_media', 'authority_knowledge'].includes(evidence.sourceType)) return 'secondary';
  if (['blog', 'social'].includes(evidence.sourceType)) return 'tertiary';
  return 'unknown';
}

function inferQualityScore(evidence) {
  const explicitSourceWeight = evidence.sourceWeight === null || evidence.sourceWeight === undefined ? Number.NaN : Number(evidence.sourceWeight);
  const sourceTypeBase = Number.isFinite(explicitSourceWeight)
    ? clamp01(explicitSourceWeight)
    : evidence.sourceType === 'authority_knowledge' && evidence.knowledgeDomainMatch === false
      ? 0.68
      : ['authority_media', 'authority_knowledge'].includes(evidence.sourceType)
        ? Number(evidence.authorityMedia?.credibilityWeight || 0.94)
        : {
    official: 0.9,
    onchain: 0.88,
    security: 0.82,
    fact_check: 0.78,
    media: 0.68,
    blog: 0.48,
    social: 0.38,
    low_quality: 0.18,
      unknown: 0.42,
    }[evidence.sourceType || 'unknown'] || 0.42;
  const tierBoost = evidence.sourceTier === 'primary' ? 0.08 : evidence.sourceTier === 'secondary' ? 0.03 : 0;
  const relationBoost = evidence.relation === 'supports' || evidence.relation === 'refutes' ? 0.05 : 0;
  const searchScoreBoost = typeof evidence.searchScore === 'number' ? Math.min(0.08, Math.max(0, evidence.searchScore) * 0.08) : 0;
  const relevance = typeof evidence.relevanceScore === 'number' ? evidence.relevanceScore : 1;
  const relevanceFactor = 0.4 + 0.6 * clamp01(relevance);
  const listingPenalty = evidence.isListingPage ? 0.82 : 1;
  return round3(clamp01((sourceTypeBase + tierBoost + relationBoost + searchScoreBoost + (evidence.freshnessScore || 0) * 0.03) * relevanceFactor * listingPenalty));
}

function inferFreshnessScore(dateLike) {
  if (!dateLike) return 0.5;
  const time = Date.parse(dateLike);
  if (Number.isNaN(time)) return 0.5;
  const ageDays = Math.max(0, (Date.now() - time) / 86_400_000);
  if (ageDays <= 30) return 1;
  if (ageDays <= 180) return 0.8;
  if (ageDays <= 365) return 0.65;
  if (ageDays <= 365 * 3) return 0.45;
  return 0.3;
}

function inferIndependenceKey(evidence) {
  const domain = evidence.domain || getDomain(evidence.url || '');
  return domain.replace(/^m\./, '').replace(/^amp\./, '');
}

function calculateConflictLevel({ supportCount, refuteCount, evidenceCount }) {
  if (evidenceCount === 0) return 0;
  if (supportCount === 0 || refuteCount === 0) return 0;
  const minority = Math.min(supportCount, refuteCount);
  return round3(Math.min(1, minority / Math.max(1, evidenceCount) + 0.25));
}

function summarizeFreshness(evidences) {
  if (evidences.length === 0) return 'no_evidence';
  const averageFreshness = average(evidences.map((evidence) => evidence.freshnessScore ?? 0.5));
  if (averageFreshness >= 0.8) return 'mostly_recent';
  if (averageFreshness >= 0.55) return 'mixed_or_moderate';
  return 'mostly_old_or_unknown';
}

function average(values) {
  if (values.length === 0) return 0;
  return round3(values.reduce((sum, value) => sum + Number(value || 0), 0) / values.length);
}

function clamp01(value) {
  return Math.max(0, Math.min(1, Number(value)));
}

function round3(value) {
  return Number(Number(value || 0).toFixed(3));
}
