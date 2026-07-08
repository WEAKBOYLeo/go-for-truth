import { runMetaVerdict, clampScore } from './metaVerdict.js';
import { calculateRiskImpactScore } from '../scoring/scoreSemantics.js';

export async function assessIndictmentSeverity({ entries, claimReports, participants, modelProvider, traces, warnings = [], config }) {
  const params = config.v3 || {};
  for (const entry of entries) {
    const claimReport = claimReports.find((item) => item.claim.id === entry.claimId);
    const claim = claimReport?.claim || { id: entry.claimId, text: entry.claimId };
    const evidenceRoom = claimReport?.evidenceRoom || { evidences: [], roomHash: '' };
    const scores = [];
    const verdicts = [];
    for (const participant of participants) {
      const verdict = await runMetaVerdict({
        role: 'severity_assessor',
        modelIdentity: participant,
        claim,
        evidenceRoom,
        pendingItem: {
          type: 'severity_scoring',
          instruction: 'If this indictment entry is valid, score its marginal damage to the overall event truthfulness.',
          entry,
        },
        modelProvider,
        traces,
        searchProvider: null,
        budget: { maxSearchCalls: 0 },
        warnings,
      });
      verdicts.push(verdict.record);
      scores.push(clampScore(verdict.json.severityScore ?? verdict.json.confidenceScore ?? verdict.record.confidenceScore, 50));
    }
    const avgScore = Math.round(scores.reduce((sum, score) => sum + score, 0) / Math.max(1, scores.length));
    entry.challengeValidityScore = Math.round(((entry.challengerSelfScore || 50) + (entry.jurorAvgScore || 50)) / 2);
    entry.challengeSeverityScore = avgScore;
    entry.riskImpactScore = calculateRiskImpactScore(entry.challengeValidityScore, entry.challengeSeverityScore);
    entry.severity = {
      scores,
      avgScore,
      disagreement: classifyDisagreement(scores, params.severityHighDisagreementGap ?? 30, params.severityMediumDisagreementGap ?? 15),
      metaVerdictIds: verdicts.map((record) => record.id),
    };
  }
  return entries;
}

export function classifyDisagreement(scores, highGap = 30, mediumGap = 15) {
  if (scores.length < 2) return 'high';
  const gap = Math.max(...scores) - Math.min(...scores);
  if (gap >= highGap) return 'high';
  if (gap >= mediumGap) return 'medium';
  return 'low';
}
