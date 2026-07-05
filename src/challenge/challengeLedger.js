import { hashObject } from '../audit/hash.js';

export function buildChallengeLedger(claim, challenges, rebuttals) {
  const rebuttalsByChallenge = new Map(rebuttals.map((rebuttal) => [rebuttal.challengeId, rebuttal]));
  const finalizedChallenges = challenges.map((challenge) => ({
    ...challenge,
    status: determineStatus(challenge, rebuttalsByChallenge.get(challenge.id)),
  }));

  const suspiciousPoints = finalizedChallenges
    .filter((challenge) => ['unresolved', 'upheld'].includes(challenge.status) && challenge.score >= 0.45)
    .map((challenge) => ({
      challengeId: challenge.id,
      text: challenge.text,
      reason: challenge.status === 'upheld'
        ? 'The rebuttal supported this challenge or evidence conflict remains strong.'
        : 'The challenge remains unresolved after rebuttal review.',
      riskScore: challenge.score,
      impactOnScore: challenge.impactOnScore ?? Number((challenge.score * 0.18).toFixed(3)),
      targetField: challenge.targetField || 'overall',
      citedEvidenceIds: challenge.citedEvidenceIds,
    }));

  const ledgerWithoutHash = {
    claimId: claim.id,
    challenges: finalizedChallenges,
    rebuttals,
    suspiciousPoints,
  };

  return { ...ledgerWithoutHash, ledgerHash: hashObject(ledgerWithoutHash) };
}

export function determineStatus(challenge, rebuttal) {
  if (!rebuttal) return 'unresolved';
  if (rebuttal.recommendedStatus) return rebuttal.recommendedStatus;
  if (rebuttal.evidenceSufficiency === 'insufficient') return 'unresolved';
  if (rebuttal.position === 'dismiss' && rebuttal.confidence >= 0.65 && rebuttal.evidenceSufficiency === 'sufficient') return 'dismissed';
  if (rebuttal.position === 'support' && rebuttal.confidence >= 0.55 && ['sufficient', 'partial'].includes(rebuttal.evidenceSufficiency || 'partial')) return 'upheld';
  if (rebuttal.position === 'dismiss' && rebuttal.confidence >= 0.65 && !rebuttal.evidenceSufficiency) return 'dismissed';
  if (rebuttal.position === 'support' && rebuttal.confidence >= 0.55 && !rebuttal.evidenceSufficiency) return 'upheld';
  return 'unresolved';
}
