import { runMetaVerdict, clampScore } from './metaVerdict.js';
import { applySupportObligationPenalty } from '../evidence/supportObligations.js';
import { calculateRiskImpactScore } from '../scoring/scoreSemantics.js';

export async function assessIndictmentSeverity({ entries, claimReports, participants, modelProvider, traces, warnings = [], config, eventSink }) {
  const params = config.v3 || {};
  for (const entry of entries) {
    const claimReport = claimReports.find((item) => item.claim.id === entry.claimId);
    const claim = claimReport?.claim || { id: entry.claimId, text: entry.claimId };
    const evidenceRoom = claimReport?.evidenceRoom || { evidences: [], roomHash: '' };
    const scores = [];
    const verdicts = [];
    await eventSink?.emit({ type: 'severity.started', stage: 'severity', claimId: entry.claimId, payload: { entryId: entry.id, participantCount: participants.length } });
    for (const participant of participants) {
      await eventSink?.emit({ type: 'model.role_assigned', stage: 'severity', claimId: entry.claimId, model: publicModel(participant), payload: { entryId: entry.id, status: 'active' } });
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
        eventSink,
      });
      verdicts.push(verdict.record);
      scores.push(clampScore(verdict.json.severityScore ?? verdict.json.confidenceScore ?? verdict.record.confidenceScore, 50));
      await eventSink?.emit({ type: 'severity.model_scored', stage: 'severity', claimId: entry.claimId, model: publicModel(participant), payload: { entryId: entry.id, modelScore: scores.at(-1), completedScores: [...scores], currentAverage: Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length), complete: scores.length === participants.length } });
    }
    const rawSeverityScore = Math.round(scores.reduce((sum, score) => sum + score, 0) / Math.max(1, scores.length));
    const rawValidityScore = Math.round(((entry.challengerSelfScore || 50) + (entry.jurorAvgScore || 50)) / 2);
    const supportAdjustment = applySupportObligationPenalty({
      rawSeverity: rawSeverityScore,
      rawValidity: rawValidityScore,
      coverage: entry.supportCoverage,
      falsificationStatus: entry.falsificationStatus,
    });
    entry.rawChallengeValidityScore = rawValidityScore;
    entry.rawChallengeSeverityScore = rawSeverityScore;
    entry.challengeValidityScore = supportAdjustment.adjustedValidity;
    entry.challengeSeverityScore = supportAdjustment.adjustedSeverity;
    entry.supportObligationAdjustment = supportAdjustment;
    entry.riskImpactScore = calculateRiskImpactScore(entry.challengeValidityScore, entry.challengeSeverityScore);
    entry.severity = {
      scores,
      rawAvgScore: rawSeverityScore,
      avgScore: entry.challengeSeverityScore,
      severityMultiplier: supportAdjustment.severityMultiplier,
      supportCoverageRatio: supportAdjustment.supportCoverageRatio,
      disagreement: classifyDisagreement(scores, params.severityHighDisagreementGap ?? 30, params.severityMediumDisagreementGap ?? 15),
      metaVerdictIds: verdicts.map((record) => record.id),
    };
    await eventSink?.emit({ type: 'severity.completed', stage: 'severity', claimId: entry.claimId, payload: { entryId: entry.id, challengeValidityScore: entry.challengeValidityScore, challengeSeverityScore: entry.challengeSeverityScore, rawChallengeValidityScore: rawValidityScore, rawChallengeSeverityScore: rawSeverityScore, severityMultiplier: supportAdjustment.severityMultiplier, supportCoverageRatio: supportAdjustment.supportCoverageRatio, riskImpactScore: entry.riskImpactScore, scores, avgScore: entry.challengeSeverityScore, disagreement: entry.severity.disagreement } });
  }
  return entries;
}

function publicModel(participant) {
  return { label: participant.label, providerId: participant.providerId, modelId: participant.modelId || participant.model, role: 'severity_assessor', realIdentity: participant.realIdentity !== false };
}

export function classifyDisagreement(scores, highGap = 30, mediumGap = 15) {
  if (scores.length < 2) return 'high';
  const gap = Math.max(...scores) - Math.min(...scores);
  if (gap >= highGap) return 'high';
  if (gap >= mediumGap) return 'medium';
  return 'low';
}
