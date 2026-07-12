import { verdictFromScore } from '../core/types.js';
import { runMetaVerdict, clampScore } from './metaVerdict.js';
import { buildScoreSemanticsSummary, scoreBandSummary } from '../scoring/scoreSemantics.js';
import { buildFinalAggregationEvidenceRoom } from '../evidence/eventEvidenceIndex.js';

export async function runFinalAggregationV3({ claimReports, indictmentEntries, participants, modelProvider, traces, warnings = [], config, eventEvidenceIndex, eventSink }) {
  if (claimReports.length === 0) {
    return {
      eventId: 'empty_event',
      inputSummary: { verifierPriors: [], indictmentEntryCount: 0 },
      modelVerdicts: [],
      agreementLevel: 'low',
      finalTruthScore: 50,
      finalVerdict: 'uncertain',
      summary: config?.outputLanguage === 'en' ? 'No externally verifiable claim was extracted from the input.' : '未能从输入中提取出可由外部证据核验的事实声明。',
    };
  }

  const eventId = `event_${claimReports.map((item) => item.claim.id).join('_')}`;
  const inputSummary = {
    verifierPriors: claimReports.map((claimReport) => ({
      claimId: claimReport.claim.id,
      agreementLevel: claimReport.modelConsensus?.agreementLevel || 'unknown',
      priorSupportScore: claimReport.priorSupportScore ?? claimReport.modelConsensus?.consensusScore ?? 50,
      consensusScore: claimReport.modelConsensus?.consensusScore ?? claimReport.priorSupportScore ?? 50,
      claimEvidenceViewHash: claimReport.claimEvidenceView?.viewHash || claimReport.evidenceRoom?.roomHash,
      citedEvidenceIds: mapLocalEvidenceIdsToGlobal(eventEvidenceIndex, claimReport.claim.id, (claimReport.evidenceRoom?.evidences || []).map((evidence) => evidence.id)),
      localCitedEvidenceIds: (claimReport.evidenceRoom?.evidences || []).map((evidence) => evidence.id),
    })),
    indictmentEntryCount: indictmentEntries.length,
    eventEvidenceIndexHash: eventEvidenceIndex?.indexHash,
    eventEvidenceCount: eventEvidenceIndex?.evidences?.length || 0,
    claimEvidenceViews: claimReports.map((claimReport) => claimReport.claimEvidenceView).filter(Boolean),
  };

  const finalEvidenceRoom = eventEvidenceIndex
    ? buildFinalAggregationEvidenceRoom(eventEvidenceIndex)
    : claimReports[0].evidenceRoom;

  const modelVerdicts = [];
  await eventSink?.emit({ type: 'final_aggregation.started', stage: 'final_aggregation', payload: { eventId, participantCount: participants.length, claimCount: claimReports.length, indictmentEntryCount: indictmentEntries.length } });
  for (const participant of participants) {
    const eventModel = { label: participant.label, providerId: participant.providerId, modelId: participant.modelId || participant.model, role: 'final_aggregator', realIdentity: participant.realIdentity !== false };
    await eventSink?.emit({ type: 'model.role_assigned', stage: 'final_aggregation', model: eventModel, payload: { eventId, status: 'active' } });
    const evidenceRoom = finalEvidenceRoom;
    const verdict = await runMetaVerdict({
      role: 'final_aggregator',
      modelIdentity: participant,
      claim: { id: eventId, text: claimReports.map((item) => item.claim.text).join(' / ') },
      evidenceRoom,
      pendingItem: {
        type: 'final_aggregation',
        instruction: 'Give the final Truth Score for the whole event from prior support scores and admitted indictment risk impacts. Only final event-level output may be called Truth Score.',
        scoreSemantics: buildScoreSemanticsSummary(),
        verifierPriors: inputSummary.verifierPriors,
        eventEvidenceIndex: eventEvidenceIndex ? {
          id: eventEvidenceIndex.id,
          schemaVersion: eventEvidenceIndex.schemaVersion,
          indexHash: eventEvidenceIndex.indexHash,
          evidenceCount: eventEvidenceIndex.evidences.length,
          sourcePolicySummary: eventEvidenceIndex.sourcePolicySummary,
          qualityProfile: eventEvidenceIndex.qualityProfile,
          claimLinks: eventEvidenceIndex.claimLinks,
        } : undefined,
        indictments: indictmentEntries.map((entry) => ({
          id: entry.id,
          claimId: entry.claimId,
          challengeText: entry.challengeText,
          challengeValidityScore: entry.challengeValidityScore,
          challengeSeverityScore: entry.challengeSeverityScore,
          riskImpactScore: entry.riskImpactScore,
          citedEvidenceIds: mapLocalEvidenceIdsToGlobal(eventEvidenceIndex, entry.claimId, entry.citedEvidenceIds),
          localCitedEvidenceIds: entry.citedEvidenceIds,
        })),
      },
      modelProvider,
      traces,
      searchProvider: null,
      budget: { maxSearchCalls: 0 },
      warnings,
      eventSink,
    });
    const modelVerdict = {
      model: participant.label,
      finalScore: clampScore(verdict.json.finalScore ?? verdict.json.confidenceScore ?? verdict.record.confidenceScore, 50),
      summaryReasonClaim: String(verdict.json.summaryReasonClaim || verdict.json.reasonClaim || verdict.record.reasonClaim).trim(),
      metaVerdictId: verdict.record.id,
      requestId: verdict.record.requestId,
    };
    modelVerdicts.push(modelVerdict);
    await eventSink?.emit({ type: 'final_aggregation.model_scored', stage: 'final_aggregation', model: eventModel, payload: modelVerdict });
  }

  const scores = modelVerdicts.map((item) => item.finalScore);
  const agreementLevel = classifyFinalAgreement(scores, config.v3?.finalDisputedGap ?? 30, config.v3?.finalLowAgreementGap ?? 18);
  const modelMedianScore = median(scores);
  const indictmentRiskSummary = buildIndictmentRiskSummary(indictmentEntries);
  const truthScoreCalculation = calculateTransparentTruthScore({
    claimReports,
    indictmentRiskSummary,
    modelMedianScore,
    agreementLevel,
    eventEvidenceIndex,
  });
  const finalTruthScore = truthScoreCalculation.finalTruthScore ?? truthScoreCalculation.blendedScore;
  const truthBand = scoreBandSummary(finalTruthScore);
  await eventSink?.emit({ type: 'final_aggregation.completed', stage: 'final_aggregation', payload: { eventId, agreementLevel, finalTruthScore, modelVerdicts, truthScoreCalculation } });
  return {
    eventId,
    inputSummary,
    scoreSemantics: buildScoreSemanticsSummary(),
    indictmentRiskSummary,
    modelVerdicts,
    agreementLevel,
    rawModelMedianScore: modelMedianScore,
    truthScoreCalculation,
    finalTruthScore,
    finalTruthBand: truthBand,
    finalVerdict: verdictFromScore(finalTruthScore),
    summary: buildSummary(finalTruthScore, agreementLevel, indictmentEntries, claimReports, truthBand, indictmentRiskSummary, config?.outputLanguage),
  };
}

function mapLocalEvidenceIdsToGlobal(eventEvidenceIndex, claimId, localIds = []) {
  if (!eventEvidenceIndex || !Array.isArray(localIds)) return Array.isArray(localIds) ? localIds : [];
  return localIds.map((localId) => {
    const link = (eventEvidenceIndex.claimLinks || []).find((item) => item.claimId === claimId && item.originalEvidenceId === localId);
    return link?.evidenceId || localId;
  });
}

function classifyFinalAgreement(scores, disputedGap, lowGap) {
  if (scores.length < 2) return 'high';
  const gap = Math.max(...scores) - Math.min(...scores);
  if (gap >= disputedGap) return 'disputed';
  if (gap >= lowGap) return 'low';
  if (gap >= 10) return 'medium';
  return 'high';
}

function median(scores) {
  if (!scores.length) return 50;
  const sorted = [...scores].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function calculateTransparentTruthScore({ claimReports, indictmentRiskSummary, modelMedianScore, agreementLevel, eventEvidenceIndex }) {
  const semanticLedgers = claimReports.map((claimReport) => claimReport.semanticTruthScore).filter(Boolean);
  const semanticAvailable = semanticLedgers.length > 0 && semanticLedgers.every((ledger) => ledger.semanticAvailable);
  if (semanticAvailable) {
    const weighted = weightedAverage(semanticLedgers.map((ledger) => ({
      score: ledger.claimScore,
      weight: ledger.claimImportance || 1,
    })));
    const finalTruthScore = clampScore(weighted, 50);
    const verificationConfidence = round3(Math.min(...semanticLedgers.map((ledger) => ledger.verificationConfidence ?? 0.5)));
    const slots = semanticLedgers.flatMap((ledger) => ledger.slots || []);
    return {
      version: 'truth_score_v4_semantic_fact_accuracy_ledger',
      formula: 'finalTruthScore = weightedAverage(claim.semanticTruthScore.claimScore); verification confidence is tracked separately from semantic truth.',
      finalTruthScore,
      rawTruthScore: finalTruthScore,
      verdict: verdictFromScore(finalTruthScore),
      verificationConfidence,
      reliabilityLevel: 'pending_gate',
      reliabilityAdjusted: false,
      claims: semanticLedgers.map((ledger) => ({
        claimId: ledger.claimId,
        claimText: ledger.claimText,
        claimImportance: ledger.claimImportance,
        claimScore: ledger.claimScore,
        verdict: ledger.verdict,
        ledgerStatus: ledger.ledgerStatus,
        canonicalSource: ledger.canonicalSource,
        canonicalFact: ledger.canonicalFact,
        claimedSlots: ledger.claimedSlots,
        canonicalSlots: ledger.canonicalSlots,
        alignedSlots: ledger.alignedSlots,
        atomicFacts: ledger.atomicFacts,
        capsApplied: ledger.capsApplied,
        uncertaintyReasons: ledger.uncertaintyReasons,
      })),
      reportAggregation: {
        method: 'importance_weighted_average',
        claimCount: semanticLedgers.length,
        semanticClaimScores: semanticLedgers.map((ledger) => ledger.claimScore),
        modelMedianScore,
        agreementLevel,
        indictmentRiskSummary,
        note: 'Model and indictment signals remain audit/verification-confidence inputs; they do not overwrite deterministic semantic slot accuracy for calibrated canonical facts.',
      },
      topCorrectSlots: slots.filter((slot) => ['exact_match', 'equivalent', 'compatible_generalization'].includes(slot.relation)).slice(0, 12),
      topIncorrectSlots: slots.filter((slot) => ['wrong_value', 'contradiction', 'overclaim'].includes(slot.relation)).slice(0, 12),
      topIncompleteSlots: slots.filter((slot) => ['partial_subset', 'partial_overlap', 'incomplete_scope'].includes(slot.relation)).slice(0, 12),
      topUnverifiedSlots: slots.filter((slot) => ['unsupported', 'unverifiable'].includes(slot.relation)).slice(0, 12),
      scoreLedger: semanticLedgers.flatMap((ledger) => ledger.scoreLedger || []),
      calibrationWarnings: semanticLedgers.flatMap((ledger) => ledger.calibrationWarnings || []),
      deterministicScore: finalTruthScore,
      modelMedianScore,
      modelWeight: 0,
      blendedScore: finalTruthScore,
    };
  }

  const priorScores = claimReports.map((claimReport) => Number(claimReport.priorSupportScore ?? claimReport.modelConsensus?.consensusScore ?? 50));
  const priorAverage = priorScores.length
    ? Math.round(priorScores.reduce((sum, score) => sum + score, 0) / priorScores.length)
    : 50;
  const riskPenalty = Math.round(
    (indictmentRiskSummary.maxRiskImpactScore || 0) * 0.35
    + (indictmentRiskSummary.averageRiskImpactScore || 0) * 0.25
    + (indictmentRiskSummary.highRiskCount || 0) * 4,
  );
  const disagreementPenalty = agreementLevel === 'disputed' ? 12 : agreementLevel === 'low' ? 7 : agreementLevel === 'medium' ? 3 : 0;
  const evidenceCount = eventEvidenceIndex?.evidences?.length || 0;
  const hasFailedClaim = claimReports.some((claimReport) => (claimReport.verdictModifiers || []).includes('claim_stage_failed'));
  const allClaimsAmbiguous = claimReports.length > 0 && claimReports.every((claimReport) => (
    (claimReport.claimQuality?.ambiguityWarnings || []).length > 0
    || (claimReport.verdictModifiers || []).includes('claim_stage_failed')
  ));
  const primarySourceCount = eventEvidenceIndex?.qualityProfile?.primarySourceCount || 0;
  const evidencePenalty = hasFailedClaim ? 0 : evidenceCount === 0 ? 18 : evidenceCount < Math.max(2, claimReports.length * 2) ? 6 : 0;
  let deterministicScore = clampScore(priorAverage - riskPenalty - disagreementPenalty - evidencePenalty, 50);
  if ((hasFailedClaim || (allClaimsAmbiguous && primarySourceCount === 0)) && deterministicScore < 45) deterministicScore = 45;
  const suppressModelDownweight = hasFailedClaim || (allClaimsAmbiguous && primarySourceCount === 0 && modelMedianScore < 45);
  const modelWeight = scoresAreUsable(modelMedianScore) && !suppressModelDownweight ? 0.25 : 0;
  const blendedScore = clampScore(Math.round(deterministicScore * (1 - modelWeight) + modelMedianScore * modelWeight), deterministicScore);
  return {
    formula: 'deterministicScore = priorAverage - riskPenalty - disagreementPenalty - evidencePenalty; blendedScore = 75% deterministicScore + 25% modelMedianScore',
    priorScores,
    priorAverage,
    riskPenalty,
    disagreementPenalty,
    evidencePenalty,
    hasFailedClaim,
    allClaimsAmbiguous,
    primarySourceCount,
    deterministicScore,
    modelMedianScore,
    modelWeight,
    blendedScore,
    verificationConfidence: 0.5,
  };
}

function weightedAverage(items) {
  const valid = items.filter((item) => Number.isFinite(Number(item.score)) && Number.isFinite(Number(item.weight)) && Number(item.weight) > 0);
  if (!valid.length) return 50;
  const totalWeight = valid.reduce((sum, item) => sum + Number(item.weight), 0);
  return Math.round(valid.reduce((sum, item) => sum + Number(item.score) * Number(item.weight), 0) / totalWeight);
}

function scoresAreUsable(score) {
  return Number.isFinite(Number(score));
}

function round3(value) {
  return Number(Number(value || 0).toFixed(3));
}

function buildSummary(score, agreementLevel, indictmentEntries, claimReports, truthBand, riskSummary, language = 'zh') {
  const highSeverity = indictmentEntries.filter((entry) => ((entry.challengeSeverityScore ?? entry.severity?.avgScore ?? 0) >= 70)).length;
  const priorConflicts = claimReports.filter((claimReport) => {
    const prior = claimReport.priorSupportScore ?? claimReport.modelConsensus?.consensusScore ?? 50;
    return Math.abs(prior - score) >= 30;
  }).length;
  if (language === 'en') return `Truth Score is ${score} (${truthBand.label}, agreement=${agreementLevel}). ${claimReports.length} claim(s) were reviewed, ${indictmentEntries.length} indictment item(s) were admitted, max risk impact is ${riskSummary.maxRiskImpactScore}, ${highSeverity} high-severity item(s) remain, and ${priorConflicts} prior/final conflict(s) were detected.`;
  return `Truth Score 为 ${score}（${truthBand.label}，一致性=${agreementLevel}）。共核验 ${claimReports.length} 条 Claim，准入 ${indictmentEntries.length} 条罪证，最高风险影响为 ${riskSummary.maxRiskImpactScore}；仍有 ${highSeverity} 条高严重性罪证，并检测到 ${priorConflicts} 处先验与终审冲突。`;
}

function buildIndictmentRiskSummary(indictmentEntries) {
  const risks = indictmentEntries.map((entry) => entry.riskImpactScore ?? 0);
  if (!risks.length) {
    return {
      entryCount: 0,
      maxRiskImpactScore: 0,
      averageRiskImpactScore: 0,
      highRiskCount: 0,
      mediumRiskCount: 0,
    };
  }
  return {
    entryCount: indictmentEntries.length,
    maxRiskImpactScore: Math.max(...risks),
    averageRiskImpactScore: Math.round(risks.reduce((sum, risk) => sum + risk, 0) / risks.length),
    highRiskCount: risks.filter((risk) => risk >= 70).length,
    mediumRiskCount: risks.filter((risk) => risk >= 40 && risk < 70).length,
  };
}
