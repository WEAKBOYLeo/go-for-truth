import { planFollowUpQueries } from '../query/planQueries.js';

export function selectFollowUpChallenges(challengeLedger, options = {}) {
  const maxChallenges = options.maxChallenges || 2;
  const minRiskScore = options.minRiskScore || 0.6;
  return challengeLedger.challenges
    .filter((challenge) => challenge.status === 'unresolved' && challenge.score >= minRiskScore)
    .sort((left, right) => right.score - left.score)
    .slice(0, maxChallenges);
}

export function shouldRunFollowUp({ round, challengeLedger, evidenceRoom, maxRounds = 1 }) {
  if (round >= maxRounds) return { run: false, reason: 'max_rounds_reached' };
  if (!evidenceRoom.evidences || evidenceRoom.evidences.length === 0) return { run: true, reason: 'no_evidence' };
  const highRisk = selectFollowUpChallenges(challengeLedger);
  if (highRisk.length === 0) return { run: false, reason: 'no_high_risk_unresolved_challenge' };
  return { run: true, reason: 'high_risk_unresolved_challenge' };
}

export function buildFollowUpPlans(claim, challengeLedger, evidenceRoom, options = {}) {
  return selectFollowUpChallenges(challengeLedger, options).map((challenge) => planFollowUpQueries(claim, challenge, evidenceRoom, {
    maxQueries: options.maxQueriesPerChallenge || 2,
  }));
}

export function createConvergenceTrace(claimId) {
  return { claimId, rounds: [] };
}

export function recordConvergenceRound(trace, round) {
  trace.rounds.push({
    round: round.round,
    newEvidenceCount: round.newEvidenceCount || 0,
    unresolvedChallengeCount: round.unresolvedChallengeCount || 0,
    dismissedChallengeCount: round.dismissedChallengeCount || 0,
    upheldChallengeCount: round.upheldChallengeCount || 0,
    followUpSearchCount: round.followUpSearchCount || 0,
    stopReason: round.stopReason,
  });
  return trace;
}

export function summarizeConvergence(claimReports = []) {
  const traces = claimReports.map((claimReport) => claimReport.convergenceTrace).filter(Boolean);
  const allRounds = traces.flatMap((trace) => trace.rounds || []);
  return {
    totalRounds: allRounds.length,
    totalFollowUpSearches: allRounds.reduce((sum, round) => sum + (round.followUpSearchCount || 0), 0),
    unresolvedHighRiskCount: claimReports.reduce((sum, claimReport) => sum + (claimReport.challengeLedger?.suspiciousPoints?.length || 0), 0),
    stopReasons: [...new Set(allRounds.map((round) => round.stopReason).filter(Boolean))],
  };
}
