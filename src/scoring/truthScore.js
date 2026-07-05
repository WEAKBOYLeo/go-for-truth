import { verdictFromScore } from '../core/types.js';
import { buildEvidenceQualityProfile } from '../evidence/evidenceQuality.js';

export function scoreClaim(claim, evidenceRoom, challengeLedger, claimQuality = {}) {
  const evidenceProfile = evidenceRoom.evidenceQualityProfile || buildEvidenceQualityProfile(evidenceRoom.evidences);
  const components = calculateScoreComponents({ claim, evidenceRoom, challengeLedger, evidenceProfile, claimQuality });
  const riskContributions = buildRiskContributions({ claim, evidenceRoom, challengeLedger, evidenceProfile, claimQuality });

  let truthScore = Math.round(
    100
    * components.evidenceSupport
    * components.evidenceQuality
    * components.sourceDiversity
    * components.consistency
    * (1 - components.challengeRisk)
    * (1 - components.refutationRisk)
    * (1 - components.uncertaintyPenalty),
  );

  if (evidenceRoom.evidences.length === 0) truthScore = Math.min(truthScore, 55);
  if (challengeLedger.suspiciousPoints.length > 0) truthScore = Math.min(truthScore, 79);

  const hasUpheldChallenge = challengeLedger.challenges.some((challenge) => challenge.status === 'upheld');
  const hasOnlyUnresolvedRisk = challengeLedger.suspiciousPoints.length > 0 && !hasUpheldChallenge;
  if (evidenceRoom.evidences.length > 0 && hasOnlyUnresolvedRisk && truthScore < 40) truthScore = 40;

  truthScore = Math.max(0, Math.min(100, truthScore));
  const falseRisk = round3(1 - ((1 - components.challengeRisk) * (1 - components.refutationRisk) * (1 - components.uncertaintyPenalty)));
  const supportConfidence = round3(components.evidenceSupport * components.evidenceQuality * components.sourceDiversity * components.consistency);
  const verdict = verdictFromScore(truthScore);
  const verdictModifiers = buildVerdictModifiers({ claimQuality, evidenceProfile, challengeLedger });
  const whyNotHigher = buildWhyNotHigher(evidenceRoom, challengeLedger, falseRisk, riskContributions, evidenceProfile, claimQuality);
  const whyNotLower = buildWhyNotLower(evidenceRoom, challengeLedger, supportConfidence, evidenceProfile);

  return {
    truthScore,
    verdict,
    supportConfidence,
    falseRisk,
    components,
    riskContributions,
    verdictModifiers,
    whyNotHigher,
    whyNotLower,
    scoreBreakdown: {
      truthScore,
      verdict,
      components,
      riskContributions,
      verdictModifiers,
      whyNotHigher,
      whyNotLower,
    },
  };
}

export function scoreOverall(claimReports) {
  if (claimReports.length === 0) {
    return {
      truthScore: 50,
      verdict: 'uncertain',
      summary: 'No externally verifiable claim was extracted from the input.',
      whyNotHigher: ['The system could not extract a verifiable factual claim.'],
      whyNotLower: ['No evidence was evaluated against a concrete claim.'],
    };
  }

  const average = Math.round(claimReports.reduce((sum, claimReport) => sum + claimReport.truthScore, 0) / claimReports.length);
  return {
    truthScore: average,
    verdict: verdictFromScore(average),
    summary: summarizeOverall(average, claimReports),
    whyNotHigher: unique(claimReports.flatMap((claimReport) => claimReport.whyNotHigher)).slice(0, 7),
    whyNotLower: unique(claimReports.flatMap((claimReport) => claimReport.whyNotLower)).slice(0, 7),
  };
}

export function buildGlobalEvidenceSummary(claimReports) {
  const evidences = claimReports.flatMap((claimReport) => claimReport.evidenceRoom?.evidences || []);
  return buildEvidenceQualityProfile(evidences);
}

function calculateScoreComponents({ evidenceRoom, challengeLedger, evidenceProfile, claimQuality }) {
  const evidenceSupport = estimateEvidenceSupport(evidenceProfile);
  const evidenceQuality = clamp01(evidenceProfile.averageQualityScore || 0.4);
  const sourceDiversity = estimateSourceDiversity(evidenceRoom, evidenceProfile);
  const consistency = estimateConsistency(evidenceProfile, challengeLedger);
  const challengeRisk = estimateChallengeRisk(challengeLedger);
  const refutationRisk = estimateRefutationRisk(evidenceRoom);
  const uncertaintyPenalty = estimateUncertaintyPenalty({ evidenceProfile, claimQuality, challengeLedger });

  return {
    evidenceSupport,
    evidenceQuality,
    sourceDiversity,
    consistency,
    challengeRisk,
    refutationRisk,
    uncertaintyPenalty,
  };
}

function estimateEvidenceSupport(profile) {
  if (profile.evidenceCount === 0) return 0.42;
  const supportRatio = profile.supportCount / profile.evidenceCount;
  const contextRatio = profile.contextCount / profile.evidenceCount;
  return round3(clamp01(0.42 + supportRatio * 0.42 + contextRatio * 0.12 + Math.min(0.12, profile.primarySourceCount * 0.04)));
}

function estimateSourceDiversity(evidenceRoom, profile) {
  if (evidenceRoom.evidences.length === 0) return 0.45;
  return round3(clamp01(0.52 + Math.min(profile.independentDomainCount, 6) * 0.07));
}

function estimateConsistency(profile, challengeLedger) {
  const unresolved = challengeLedger.challenges.filter((challenge) => challenge.status === 'unresolved').length;
  const upheld = challengeLedger.challenges.filter((challenge) => challenge.status === 'upheld').length;
  return round3(clamp01(0.9 - profile.conflictLevel * 0.28 - upheld * 0.16 - unresolved * 0.05));
}

function estimateChallengeRisk(challengeLedger) {
  const risks = challengeLedger.challenges
    .filter((challenge) => ['unresolved', 'upheld'].includes(challenge.status))
    .map((challenge) => challenge.status === 'upheld' ? Math.min(0.85, challenge.score + 0.12) : challenge.score * 0.55);
  return combineRisks(risks, 0.06);
}

function estimateRefutationRisk(evidenceRoom) {
  const risks = evidenceRoom.evidences
    .filter((evidence) => evidence.relation === 'refutes')
    .map((evidence) => Math.min(0.68, 0.22 + (evidence.relationScore || 0) * 0.36 + (evidence.qualityScore || 0) * 0.18));
  return combineRisks(risks, 0.04);
}

function estimateUncertaintyPenalty({ evidenceProfile, claimQuality, challengeLedger }) {
  let penalty = 0;
  if (evidenceProfile.evidenceCount < 3) penalty += 0.16;
  if (evidenceProfile.primarySourceCount === 0) penalty += 0.08;
  if ((claimQuality.checkability ?? 1) < 0.55) penalty += 0.12;
  if ((claimQuality.ambiguityWarnings || []).length > 0) penalty += 0.05;
  if (challengeLedger.suspiciousPoints.length > 0) penalty += 0.06;
  return round3(clamp01(penalty));
}

function buildRiskContributions({ evidenceRoom, challengeLedger, evidenceProfile, claimQuality }) {
  const contributions = [];
  for (const challenge of challengeLedger.challenges) {
    if (challenge.status === 'unresolved' || challenge.status === 'upheld') {
      contributions.push({
        type: challenge.status === 'upheld' ? 'upheld_challenge' : 'unresolved_challenge',
        id: challenge.id,
        description: challenge.text,
        impact: round3(challenge.impactOnScore ?? challenge.score * 0.18),
      });
    }
  }
  for (const evidence of evidenceRoom.evidences.filter((item) => item.relation === 'refutes')) {
    contributions.push({
      type: 'refuting_evidence',
      id: evidence.id,
      description: evidence.relationRationale || `Evidence ${evidence.id} appears to refute or correct the claim.`,
      impact: round3(0.08 + (evidence.qualityScore || 0) * 0.08),
    });
  }
  if (evidenceProfile.averageQualityScore < 0.5 && evidenceProfile.evidenceCount > 0) {
    contributions.push({ type: 'low_quality_evidence', description: 'Average evidence quality is low.', impact: 0.08 });
  }
  if (evidenceProfile.independentDomainCount <= 1 && evidenceProfile.evidenceCount > 1) {
    contributions.push({ type: 'source_concentration', description: 'Evidence is concentrated in too few independent domains.', impact: 0.07 });
  }
  if ((claimQuality.ambiguityWarnings || []).length > 0) {
    contributions.push({ type: 'claim_ambiguity', description: claimQuality.ambiguityWarnings.join('; '), impact: 0.06 });
  }
  return contributions.sort((left, right) => right.impact - left.impact).slice(0, 8);
}

function buildVerdictModifiers({ claimQuality, evidenceProfile, challengeLedger }) {
  const modifiers = [];
  if (evidenceProfile.evidenceCount < 3) modifiers.push('evidence_insufficient');
  if (evidenceProfile.conflictLevel > 0.25 || evidenceProfile.refuteCount > 0) modifiers.push('conflicting_evidence');
  if (evidenceProfile.independentDomainCount <= 1 && evidenceProfile.evidenceCount > 1) modifiers.push('source_concentrated');
  if ((claimQuality.ambiguityWarnings || []).length > 0) modifiers.push('claim_ambiguous');
  if (evidenceProfile.primarySourceCount === 0) modifiers.push('needs_primary_source');
  if (challengeLedger.suspiciousPoints.length > 0) modifiers.push('unresolved_challenge');
  return [...new Set(modifiers)];
}

function buildWhyNotHigher(evidenceRoom, challengeLedger, falseRisk, riskContributions, profile, claimQuality) {
  const reasons = [];
  if (profile.evidenceCount < 3) reasons.push('Evidence Room contains fewer than three evidence items.');
  if (profile.primarySourceCount === 0) reasons.push('No clearly primary source was identified.');
  if (profile.refuteCount > 0) reasons.push('At least one evidence item appears to refute or correct the claim.');
  if (challengeLedger.suspiciousPoints.length > 0) reasons.push('At least one high-impact challenge remains unresolved or upheld.');
  if ((claimQuality.ambiguityWarnings || []).length > 0) reasons.push(`Claim ambiguity remains: ${claimQuality.ambiguityWarnings.join('; ')}`);
  if (falseRisk > 0.4) reasons.push('FalseRisk remains elevated after evidence and challenge review.');
  for (const contribution of riskContributions.slice(0, 2)) reasons.push(`Risk contribution: ${contribution.description}`);
  return unique(reasons).slice(0, 7).length > 0 ? unique(reasons).slice(0, 7) : ['No major unresolved limitation was identified in V1-refine scoring.'];
}

function buildWhyNotLower(evidenceRoom, challengeLedger, supportConfidence, profile) {
  const reasons = [];
  if (profile.evidenceCount > 0) reasons.push('Evidence Room contains external evidence related to the claim.');
  if (profile.supportCount > 0) reasons.push('At least one evidence item appears to support the claim.');
  if (profile.independentDomainCount >= 2) reasons.push('Evidence comes from multiple independent domains.');
  if (challengeLedger.challenges.some((challenge) => challenge.status === 'dismissed')) reasons.push('At least one challenge was dismissed by rebuttal review.');
  if (supportConfidence >= 0.5) reasons.push('SupportConfidence remains moderate based on V1-refine evidence signals.');
  return reasons.length > 0 ? reasons : ['The score is not lower because no direct refutation was established.'];
}

function summarizeOverall(score, claimReports) {
  const suspiciousCount = claimReports.reduce((sum, claimReport) => sum + claimReport.challengeLedger.suspiciousPoints.length, 0);
  const followUps = claimReports.reduce((sum, claimReport) => sum + (claimReport.convergenceTrace?.rounds || []).reduce((inner, round) => inner + (round.followUpSearchCount || 0), 0), 0);
  return `Overall Truth Score is ${score}. ${claimReports.length} claim(s) were reviewed, with ${suspiciousCount} suspicious point(s) remaining and ${followUps} follow-up search(es) recorded.`;
}

function combineRisks(risks, base = 0) {
  if (risks.length === 0) return base;
  const product = risks.reduce((acc, risk) => acc * (1 - clamp01(risk)), 1);
  return round3(clamp01(1 - product));
}

function clamp01(value) {
  return Math.max(0, Math.min(1, Number(value)));
}

function round3(value) {
  return Number(Number(value || 0).toFixed(3));
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}
