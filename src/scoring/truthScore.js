import { verdictFromScore } from '../core/types.js';
import { buildEvidenceQualityProfile } from '../evidence/evidenceQuality.js';
import { scoreBandSummary } from './scoreSemantics.js';
import { buildSemanticTruthScoreLedger } from './semanticTruthScore.js';

const CONSENSUS_FACTORS = {
  high: 1,
  medium: 0.9,
  low: 0.75,
  disputed: 0.55,
};

export function scoreClaim(claim, evidenceRoom, challengeLedger, claimQuality = {}, modelConsensus) {
  const evidenceProfile = evidenceRoom.evidenceQualityProfile || buildEvidenceQualityProfile(evidenceRoom.evidences);
  const components = calculateScoreComponents({ claim, evidenceRoom, challengeLedger, evidenceProfile, claimQuality, modelConsensus });
  const riskContributions = buildRiskContributions({ claim, evidenceRoom, challengeLedger, evidenceProfile, claimQuality, modelConsensus });

  let priorSupportScore = Math.round(
    100
    * components.evidenceSupport
    * components.evidenceQuality
    * components.sourceDiversity
    * components.consistency
    * (1 - components.challengeRisk)
    * (1 - components.refutationRisk)
    * (1 - components.uncertaintyPenalty),
  );

  if (typeof modelConsensus?.consensusScore === 'number') {
    const consensusWeight = consensusBlendWeight(modelConsensus);
    priorSupportScore = Math.round(priorSupportScore * (1 - consensusWeight) + modelConsensus.consensusScore * consensusWeight);
  }

  if (modelConsensus?.agreementLevel === 'disputed') priorSupportScore = Math.round(50 + (priorSupportScore - 50) * 0.55);
  if (evidenceRoom.evidences.length === 0) priorSupportScore = Math.min(priorSupportScore, 55);
  if (challengeLedger.suspiciousPoints.length > 0) priorSupportScore = Math.min(priorSupportScore, 79);

  const hasUpheldChallenge = challengeLedger.challenges.some((challenge) => challenge.status === 'upheld');
  const hasOnlyUnresolvedRisk = challengeLedger.suspiciousPoints.length > 0 && !hasUpheldChallenge;
  if (evidenceRoom.evidences.length > 0 && hasOnlyUnresolvedRisk && priorSupportScore < 40) priorSupportScore = 40;
  if (shouldUseUncertainFloor({ evidenceRoom, modelConsensus, challengeLedger, claimQuality }) && priorSupportScore < 45) priorSupportScore = 45;
  if (shouldTreatAsInsufficientEvidence({ evidenceRoom, claimQuality }) && priorSupportScore < 50) priorSupportScore = 50;

  priorSupportScore = Math.max(0, Math.min(100, priorSupportScore));
  if (modelConsensus?.agreementLevel === 'disputed') {
    if (priorSupportScore >= 80) priorSupportScore = 79;
    if (priorSupportScore < 20) priorSupportScore = 20;
  }

  const falseRisk = round3(1 - ((1 - components.challengeRisk) * (1 - components.refutationRisk) * (1 - components.uncertaintyPenalty)));
  const supportConfidence = round3(components.evidenceSupport * components.evidenceQuality * components.sourceDiversity * components.consistency);
  const verdict = verdictFromScore(priorSupportScore);
  const verdictModifiers = buildVerdictModifiers({ claimQuality, evidenceProfile, challengeLedger, modelConsensus });
  const whyNotHigher = buildWhyNotHigher(evidenceRoom, challengeLedger, falseRisk, riskContributions, evidenceProfile, claimQuality, modelConsensus);
  const whyNotLower = buildWhyNotLower(evidenceRoom, challengeLedger, supportConfidence, evidenceProfile, modelConsensus);

  const semanticTruthScore = buildSemanticTruthScoreLedger({
    claim,
    evidenceRoom,
    challengeLedger,
    claimQuality,
    modelConsensus,
    fallbackScore: priorSupportScore,
  });

  if (semanticTruthScore.semanticAvailable) {
    priorSupportScore = semanticTruthScore.claimScore;
  }

  const finalVerdict = semanticTruthScore.semanticAvailable ? semanticTruthScore.verdict : verdict;
  const priorBand = scoreBandSummary(priorSupportScore);
  return {
    priorSupportScore,
    priorSupportVerdict: finalVerdict,
    priorSupportBand: priorBand,
    supportConfidence,
    falseRisk,
    components,
    riskContributions,
    verdictModifiers,
    whyNotHigher,
    whyNotLower,
    semanticTruthScore,
    slotBreakdown: semanticTruthScore.slots,
    scoreBreakdown: {
      scoreType: semanticTruthScore.semanticAvailable ? 'semantic_fact_accuracy_ledger' : 'prior_support',
      priorSupportScore,
      priorSupportVerdict: finalVerdict,
      priorSupportBand: priorBand,
      semanticTruthScore,
      slotBreakdown: semanticTruthScore.slots,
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
      priorSupportScore: 50,
      priorSupportVerdict: 'uncertain',
      summary: 'No externally verifiable claim was extracted from the input.',
      whyNotHigher: ['The system could not extract a verifiable factual claim.'],
      whyNotLower: ['No evidence was evaluated against a concrete claim.'],
    };
  }

  const average = Math.round(claimReports.reduce((sum, claimReport) => sum + claimReport.priorSupportScore, 0) / claimReports.length);
  return {
    priorSupportScore: average,
    priorSupportVerdict: verdictFromScore(average),
    priorSupportBand: scoreBandSummary(average),
    summary: summarizeOverall(average, claimReports),
    whyNotHigher: unique(claimReports.flatMap((claimReport) => claimReport.whyNotHigher)).slice(0, 7),
    whyNotLower: unique(claimReports.flatMap((claimReport) => claimReport.whyNotLower)).slice(0, 7),
  };
}

export function buildGlobalEvidenceSummary(claimReports) {
  const evidences = claimReports.flatMap((claimReport) => claimReport.evidenceRoom?.evidences || []);
  return buildEvidenceQualityProfile(evidences);
}

function consensusBlendWeight(modelConsensus) {
  const score = Number(modelConsensus?.consensusScore);
  if (!Number.isFinite(score)) return 0.28;
  if (modelConsensus?.agreementLevel === 'high' && (score >= 80 || score <= 20)) return 0.9;
  if (modelConsensus?.agreementLevel === 'high') return 0.6;
  if (modelConsensus?.agreementLevel === 'medium') return 0.5;
  if (modelConsensus?.agreementLevel === 'low') return 0.38;
  if (modelConsensus?.agreementLevel === 'disputed') return 0.32;
  return 0.45;
}

function shouldUseUncertainFloor({ evidenceRoom, modelConsensus, challengeLedger, claimQuality }) {
  const consensusScore = Number(modelConsensus?.consensusScore);
  const verifierResults = modelConsensus?.verifierResults || [];
  const allVerifierUncertain = verifierResults.length > 0 && verifierResults.every((item) => item.verdict === 'uncertain');
  const hasDirectRefutation = evidenceRoom.evidences.some((evidence) => evidence.relation === 'refutes');
  const hasUpheldNonSourceChallenge = challengeLedger.challenges.some((challenge) => challenge.status === 'upheld' && !/source|一手来源|证据|evidence/i.test(challenge.text || ''));
  const ambiguousOrUnderspecified = (claimQuality.ambiguityWarnings || []).length > 0;
  return allVerifierUncertain
    && Number.isFinite(consensusScore)
    && consensusScore >= 35
    && consensusScore <= 65
    && !hasDirectRefutation
    && !hasUpheldNonSourceChallenge
    && (ambiguousOrUnderspecified || evidenceRoom.evidences.length > 0);
}

function shouldTreatAsInsufficientEvidence({ evidenceRoom, claimQuality }) {
  const warnings = claimQuality.ambiguityWarnings || [];
  const vagueSubject = warnings.includes('subject_or_entity_is_underspecified');
  const unpublic = warnings.includes('claim_depends_on_unpublic_information');
  const hasDirectRefutation = evidenceRoom.evidences.some((evidence) => evidence.relation === 'refutes');
  const hasPrimarySource = (evidenceRoom.evidenceQualityProfile?.primarySourceCount || 0) > 0;
  return !hasDirectRefutation && !hasPrimarySource && (vagueSubject || unpublic);
}

function calculateScoreComponents({ evidenceRoom, challengeLedger, evidenceProfile, claimQuality, modelConsensus }) {
  const evidenceSupport = estimateEvidenceSupport(evidenceProfile);
  const evidenceQuality = clamp01(evidenceProfile.averageQualityScore || 0.4);
  const sourceDiversity = estimateSourceDiversity(evidenceRoom, evidenceProfile);
  const baseConsistency = estimateConsistency(evidenceProfile, challengeLedger);
  const modelConsensusFactor = CONSENSUS_FACTORS[modelConsensus?.agreementLevel] ?? 1;
  const consistency = round3(clamp01(baseConsistency * modelConsensusFactor));
  const challengeRisk = estimateChallengeRisk(challengeLedger);
  const refutationRisk = estimateRefutationRisk(evidenceRoom);
  const uncertaintyPenalty = estimateUncertaintyPenalty({ evidenceProfile, claimQuality, challengeLedger, modelConsensus });

  return {
    evidenceSupport,
    evidenceQuality,
    sourceDiversity,
    consistency,
    modelConsensusFactor,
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

function estimateUncertaintyPenalty({ evidenceProfile, claimQuality, challengeLedger, modelConsensus }) {
  let penalty = 0;
  if (evidenceProfile.evidenceCount < 3) penalty += 0.16;
  if (evidenceProfile.primarySourceCount === 0) penalty += 0.08;
  if ((evidenceProfile.averageRelevanceScore ?? 1) < 0.2) penalty += 0.1;
  if ((claimQuality.checkability ?? 1) < 0.55) penalty += 0.12;
  if ((claimQuality.ambiguityWarnings || []).length > 0) penalty += 0.05;
  if (challengeLedger.suspiciousPoints.length > 0) penalty += 0.06;
  if (modelConsensus?.agreementLevel === 'low') penalty += 0.08;
  if (modelConsensus?.agreementLevel === 'disputed') penalty += 0.16;
  return round3(clamp01(penalty));
}

function buildRiskContributions({ evidenceRoom, challengeLedger, evidenceProfile, claimQuality, modelConsensus }) {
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
  if (modelConsensus?.agreementLevel === 'disputed') {
    contributions.push({ type: 'model_disagreement', description: modelConsensus.consensusNote, impact: 0.16 });
  } else if (modelConsensus?.agreementLevel === 'low') {
    contributions.push({ type: 'model_disagreement', description: modelConsensus.consensusNote, impact: 0.08 });
  }
  if (evidenceProfile.averageQualityScore < 0.5 && evidenceProfile.evidenceCount > 0) {
    contributions.push({ type: 'low_quality_evidence', description: 'Average evidence quality is low after relevance adjustment.', impact: 0.08 });
  }
  if (evidenceProfile.independentDomainCount <= 1 && evidenceProfile.evidenceCount > 1) {
    contributions.push({ type: 'source_concentration', description: 'Evidence is concentrated in too few independent semantic clusters or domains.', impact: 0.07 });
  }
  if ((claimQuality.ambiguityWarnings || []).length > 0) {
    contributions.push({ type: 'claim_ambiguity', description: claimQuality.ambiguityWarnings.join('; '), impact: 0.06 });
  }
  return contributions.sort((left, right) => right.impact - left.impact).slice(0, 8);
}

function buildVerdictModifiers({ claimQuality, evidenceProfile, challengeLedger, modelConsensus }) {
  const modifiers = [];
  if (evidenceProfile.evidenceCount < 3) modifiers.push('evidence_insufficient');
  if (evidenceProfile.lowRelevanceCount > 0) modifiers.push('low_relevance_evidence_present');
  if (evidenceProfile.duplicateCount > 0) modifiers.push('duplicate_evidence_clustered');
  if (evidenceProfile.conflictLevel > 0.25 || evidenceProfile.refuteCount > 0) modifiers.push('conflicting_evidence');
  if (evidenceProfile.independentDomainCount <= 1 && evidenceProfile.evidenceCount > 1) modifiers.push('source_concentrated');
  if ((claimQuality.ambiguityWarnings || []).length > 0) modifiers.push('claim_ambiguous');
  if (evidenceProfile.primarySourceCount === 0) modifiers.push('needs_primary_source');
  if (challengeLedger.suspiciousPoints.length > 0) modifiers.push('unresolved_challenge');
  if (modelConsensus?.agreementLevel === 'disputed') modifiers.push('model_disputed');
  if (modelConsensus?.agreementLevel === 'low') modifiers.push('model_low_agreement');
  return [...new Set(modifiers)];
}

function buildWhyNotHigher(evidenceRoom, challengeLedger, falseRisk, riskContributions, profile, claimQuality, modelConsensus) {
  const reasons = [];
  if (modelConsensus?.agreementLevel === 'disputed') reasons.push('不同厂商模型（Kimi / MiniMax）对该 claim 结论存在方向性分歧，系统按不确定处理。');
  if (profile.evidenceCount < 3) reasons.push('Evidence Room contains fewer than three evidence items.');
  if (profile.primarySourceCount === 0) reasons.push('No clearly primary source was identified.');
  if (profile.refuteCount > 0) reasons.push('At least one evidence item appears to refute or correct the claim.');
  if (challengeLedger.suspiciousPoints.length > 0) reasons.push('At least one high-impact challenge remains unresolved or upheld.');
  if ((profile.averageRelevanceScore ?? 1) < 0.25) reasons.push('Average evidence relevance is low after V2 relevance-gate adjustment.');
  if ((claimQuality.ambiguityWarnings || []).length > 0) reasons.push(`Claim ambiguity remains: ${claimQuality.ambiguityWarnings.join('; ')}`);
  if (falseRisk > 0.4) reasons.push('FalseRisk remains elevated after evidence and challenge review.');
  for (const contribution of riskContributions.slice(0, 2)) reasons.push(`Risk contribution: ${contribution.description}`);
  return unique(reasons).slice(0, 7).length > 0 ? unique(reasons).slice(0, 7) : ['No major unresolved limitation was identified in V2 scoring.'];
}

function buildWhyNotLower(evidenceRoom, challengeLedger, supportConfidence, profile, modelConsensus) {
  const reasons = [];
  if (profile.evidenceCount > 0) reasons.push('Evidence Room contains external evidence related to the claim.');
  if (profile.supportCount > 0) reasons.push('At least one evidence item appears to support the claim.');
  if (profile.independentDomainCount >= 2) reasons.push('Evidence comes from multiple independent semantic clusters or domains.');
  if (challengeLedger.challenges.some((challenge) => challenge.status === 'dismissed')) reasons.push('At least one challenge was dismissed by rebuttal review.');
  if (['high', 'medium'].includes(modelConsensus?.agreementLevel)) reasons.push('Independent vendor models were broadly aligned.');
  if (supportConfidence >= 0.5) reasons.push('SupportConfidence remains moderate based on V2 evidence and consensus signals.');
  return reasons.length > 0 ? reasons : ['The score is not lower because no direct refutation was established.'];
}

function summarizeOverall(score, claimReports) {
  const suspiciousCount = claimReports.reduce((sum, claimReport) => sum + claimReport.challengeLedger.suspiciousPoints.length, 0);
  const followUps = claimReports.reduce((sum, claimReport) => sum + (claimReport.convergenceTrace?.rounds || []).reduce((inner, round) => inner + (round.followUpSearchCount || 0), 0), 0);
  const disputed = claimReports.filter((claimReport) => claimReport.modelConsensus?.agreementLevel === 'disputed').length;
  return `Overall prior support score is ${score}. ${claimReports.length} claim(s) were reviewed, with ${suspiciousCount} suspicious point(s), ${followUps} follow-up search(es), and ${disputed} disputed model consensus result(s).`;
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
