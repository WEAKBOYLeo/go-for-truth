import { verdictFromScore } from '../core/types.js';

export function scoreClaim(claim, evidenceRoom, challengeLedger) {
  const evidenceQuality = estimateEvidenceQuality(evidenceRoom);
  const evidenceConsistency = estimateEvidenceConsistency(challengeLedger);
  const sourceDiversity = estimateSourceDiversity(evidenceRoom);
  let supportConfidence = evidenceQuality * evidenceConsistency * sourceDiversity;

  if (evidenceRoom.evidences.length === 0) supportConfidence = Math.min(supportConfidence, 0.45);

  const falseRisk = estimateFalseRisk(challengeLedger);
  let truthScore = Math.round(100 * supportConfidence * (1 - falseRisk));

  if (evidenceRoom.evidences.length === 0) truthScore = Math.min(truthScore, 55);
  if (challengeLedger.suspiciousPoints.length > 0) truthScore = Math.min(truthScore, 79);

  const hasUpheldChallenge = challengeLedger.challenges.some((challenge) => challenge.status === 'upheld');
  const hasOnlyUnresolvedRisk = challengeLedger.suspiciousPoints.length > 0 && !hasUpheldChallenge;
  if (evidenceRoom.evidences.length > 0 && hasOnlyUnresolvedRisk && truthScore < 40) truthScore = 40;

  truthScore = Math.max(0, Math.min(100, truthScore));

  return {
    truthScore,
    verdict: verdictFromScore(truthScore),
    supportConfidence: round3(supportConfidence),
    falseRisk: round3(falseRisk),
    whyNotHigher: buildWhyNotHigher(evidenceRoom, challengeLedger, falseRisk),
    whyNotLower: buildWhyNotLower(evidenceRoom, challengeLedger, supportConfidence),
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
    whyNotHigher: unique(claimReports.flatMap((claimReport) => claimReport.whyNotHigher)).slice(0, 5),
    whyNotLower: unique(claimReports.flatMap((claimReport) => claimReport.whyNotLower)).slice(0, 5),
  };
}

function estimateEvidenceQuality(evidenceRoom) {
  if (evidenceRoom.evidences.length === 0) return 0.4;
  const hasOfficial = evidenceRoom.evidences.some((evidence) => evidence.sourceType === 'official');
  const hasMedia = evidenceRoom.evidences.some((evidence) => evidence.sourceType === 'media');
  const enoughEvidence = evidenceRoom.evidences.length >= 3;
  return clamp01(0.5 + (hasOfficial ? 0.2 : 0) + (hasMedia ? 0.12 : 0) + (enoughEvidence ? 0.1 : 0));
}

function estimateEvidenceConsistency(challengeLedger) {
  const upheld = challengeLedger.challenges.filter((challenge) => challenge.status === 'upheld').length;
  const unresolved = challengeLedger.challenges.filter((challenge) => challenge.status === 'unresolved').length;
  return clamp01(0.9 - upheld * 0.2 - unresolved * 0.08);
}

function estimateSourceDiversity(evidenceRoom) {
  if (evidenceRoom.evidences.length === 0) return 0.45;
  const domains = new Set(evidenceRoom.evidences.map((evidence) => evidence.domain));
  return clamp01(0.55 + Math.min(domains.size, 5) * 0.08);
}

function estimateFalseRisk(challengeLedger) {
  const risks = challengeLedger.challenges
    .filter((challenge) => ['unresolved', 'upheld'].includes(challenge.status))
    .map((challenge) => challenge.status === 'upheld' ? Math.min(0.9, challenge.score + 0.15) : challenge.score * 0.75);
  if (risks.length === 0) return 0.08;
  const product = risks.reduce((acc, risk) => acc * (1 - clamp01(risk)), 1);
  return clamp01(1 - product);
}

function buildWhyNotHigher(evidenceRoom, challengeLedger, falseRisk) {
  const reasons = [];
  if (evidenceRoom.evidences.length < 3) reasons.push('Evidence Room contains fewer than three evidence items.');
  if (!evidenceRoom.evidences.some((evidence) => evidence.sourceType === 'official')) reasons.push('No clearly official or primary source was identified.');
  if (challengeLedger.suspiciousPoints.length > 0) reasons.push('At least one high-impact challenge remains unresolved or upheld.');
  if (falseRisk > 0.4) reasons.push('FalseRisk remains elevated after challenge review.');
  return reasons.length > 0 ? reasons : ['No major unresolved limitation was identified in V1 scoring.'];
}

function buildWhyNotLower(evidenceRoom, challengeLedger, supportConfidence) {
  const reasons = [];
  if (evidenceRoom.evidences.length > 0) reasons.push('Evidence Room contains external evidence related to the claim.');
  if (new Set(evidenceRoom.evidences.map((evidence) => evidence.domain)).size >= 2) reasons.push('Evidence comes from multiple domains.');
  if (challengeLedger.challenges.some((challenge) => challenge.status === 'dismissed')) reasons.push('At least one challenge was dismissed by rebuttal review.');
  if (supportConfidence >= 0.5) reasons.push('SupportConfidence remains moderate based on V1 evidence signals.');
  return reasons.length > 0 ? reasons : ['The score is not lower because no direct refutation was established.'];
}

function summarizeOverall(score, claimReports) {
  const suspiciousCount = claimReports.reduce((sum, claimReport) => sum + claimReport.challengeLedger.suspiciousPoints.length, 0);
  return `Overall Truth Score is ${score}. ${claimReports.length} claim(s) were reviewed, with ${suspiciousCount} suspicious point(s) remaining.`;
}

function clamp01(value) {
  return Math.max(0, Math.min(1, Number(value)));
}

function round3(value) {
  return Number(value.toFixed(3));
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}
