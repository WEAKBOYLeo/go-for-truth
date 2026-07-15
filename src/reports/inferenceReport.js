export function buildInferenceReport({ id, createdAt, input, claimReports = [], eventEvidenceIndex, eventIndictmentRoom, finalAggregation, overallPriorSupport, inferenceSteps = [] }) {
  const challengeItems = buildChallengeItems(claimReports, eventIndictmentRoom);
  const evidenceItems = buildEvidenceItems(eventEvidenceIndex, claimReports);
  const reasoningRounds = buildReasoningRounds(claimReports);
  const truthScoreCalculation = buildTruthScoreCalculation({ finalAggregation, overallPriorSupport, eventIndictmentRoom });

  return {
    timeId: id,
    createdAt,
    subjectText: input?.rawInput || input?.normalizedText || '',
    inputType: input?.inputType || 'text',
    inferenceSteps,
    reasoningRounds,
    evidenceRoom: evidenceItems,
    challenges: challengeItems,
    truthScoreCalculation,
  };
}

function buildReasoningRounds(claimReports) {
  const byClaim = claimReports.map((claimReport) => {
    const evidenceRounds = claimReport.convergenceTrace?.rounds || [];
    const v3Rounds = claimReport.convergenceTraceV3?.rounds || [];
    return {
      claimId: claimReport.claim?.id,
      claimText: claimReport.claim?.text,
      evidenceReviewRounds: evidenceRounds.length,
      v3ChallengeJuryRounds: v3Rounds.length,
      totalRounds: evidenceRounds.length + v3Rounds.length,
      evidenceRoundDetails: evidenceRounds.map((round) => ({
        round: round.round,
        newEvidenceCount: round.newEvidenceCount,
        unresolvedChallengeCount: round.unresolvedChallengeCount,
        upheldChallengeCount: round.upheldChallengeCount,
        dismissedChallengeCount: round.dismissedChallengeCount,
        followUpSearchCount: round.followUpSearchCount,
        stopReason: round.stopReason,
      })),
      v3RoundDetails: v3Rounds.map((round) => ({
        round: round.round,
        challengerModel: round.challengerModel,
        outcome: round.outcome,
        entryId: round.entryId,
      })),
    };
  });

  return {
    total: byClaim.reduce((sum, item) => sum + item.totalRounds, 0),
    evidenceReviewTotal: byClaim.reduce((sum, item) => sum + item.evidenceReviewRounds, 0),
    v3ChallengeJuryTotal: byClaim.reduce((sum, item) => sum + item.v3ChallengeJuryRounds, 0),
    byClaim,
  };
}

function buildEvidenceItems(eventEvidenceIndex, claimReports) {
  if (eventEvidenceIndex?.evidences?.length) {
    return eventEvidenceIndex.evidences.map((evidence) => {
      const links = (eventEvidenceIndex.claimLinks || []).filter((link) => link.evidenceId === evidence.id);
      return {
        id: evidence.id,
        title: evidence.title,
        url: evidence.canonicalUrl || evidence.url,
        domain: evidence.domain,
        sourceType: evidence.sourceType,
        sourceTier: evidence.sourceTier,
        reputationTier: evidence.reputationTier,
        authorityMedia: evidence.authorityMedia,
        knowledgeDomainMatch: evidence.knowledgeDomainMatch,
        searchLane: evidence.searchLane,
        qualityScore: evidence.qualityScore,
        relevanceScore: evidence.relevanceScore,
        extractionStatus: evidence.extraction?.status,
        contentHash: evidence.extraction?.contentHash || evidence.contentHash,
        excerpt: evidence.excerpts?.[0]?.text || evidence.snippet || '',
        claimLinks: links.map((link) => ({
          claimId: link.claimId,
          relation: link.relation,
          relevanceGate: link.relevanceGate,
          originalEvidenceId: link.originalEvidenceId,
        })),
      };
    });
  }

  return claimReports.flatMap((claimReport) => (claimReport.evidenceRoom?.evidences || []).map((evidence) => ({
    id: `${claimReport.claim?.id}:${evidence.id}`,
    title: evidence.title,
    url: evidence.url,
    domain: evidence.domain,
    sourceType: evidence.sourceType,
    sourceTier: evidence.sourceTier,
    reputationTier: evidence.reputationTier,
    authorityMedia: evidence.authorityMedia,
    knowledgeDomainMatch: evidence.knowledgeDomainMatch,
    searchLane: evidence.searchLane,
    qualityScore: evidence.qualityScore,
    relevanceScore: evidence.relevanceScore,
    relation: evidence.relation,
    extractionStatus: evidence.extraction?.status,
    contentHash: evidence.contentHash,
    excerpt: evidence.excerpts?.[0]?.text || evidence.snippet || '',
    claimLinks: [{ claimId: claimReport.claim?.id, relation: evidence.relation, relevanceGate: evidence.relevanceGate, originalEvidenceId: evidence.id }],
  })));
}

function buildChallengeItems(claimReports, eventIndictmentRoom) {
  const ledgerChallenges = claimReports.flatMap((claimReport) => (claimReport.challengeLedger?.challenges || []).map((challenge) => ({
    source: 'challenge_ledger',
    id: challenge.id,
    claimId: claimReport.claim?.id,
    claimText: claimReport.claim?.text,
    challengeText: challenge.text,
    status: challenge.status,
    challengeScore: normalizeScore(challenge.score, null),
    challengeValidityScore: normalizeScore(challenge.score, null),
    challengeSeverityScore: null,
    riskImpactScore: normalizeScore(challenge.impactOnScore, null),
    citedEvidenceIds: challenge.citedEvidenceIds || [],
  })));

  const admitted = (eventIndictmentRoom?.entries || []).map((entry) => ({
    source: 'v3_indictment_room',
    id: entry.id,
    claimId: entry.claimId,
    challengeText: entry.challengeText,
    status: 'admitted',
    challengerModel: entry.challengerModel,
    challengeScore: normalizeScore(entry.challengerSelfScore, null),
    challengerSelfScore: normalizeScore(entry.challengerSelfScore, null),
    jurorScores: entry.jurorScores || [],
    jurorAvgScore: normalizeScore(entry.jurorAvgScore, null),
    challengeValidityScore: normalizeScore(entry.challengeValidityScore, null),
    challengeSeverityScore: normalizeScore(entry.challengeSeverityScore, null),
    riskImpactScore: normalizeScore(entry.riskImpactScore, null),
    severityScores: entry.severity?.scores || [],
    severityDisagreement: entry.severity?.disagreement,
    rawChallengeValidityScore: normalizeScore(entry.rawChallengeValidityScore, null),
    rawChallengeSeverityScore: normalizeScore(entry.rawChallengeSeverityScore, null),
    supportCoverage: entry.supportCoverage,
    supportObligationAdjustment: entry.supportObligationAdjustment,
    falsificationStatus: entry.falsificationStatus,
    targetEvidenceIds: entry.targetEvidenceIds || [],
    citedEvidenceIds: entry.citedEvidenceIds || [],
  }));

  const rejected = claimReports.flatMap((claimReport) => (claimReport.indictmentRoom?.rejections || []).map((item) => ({
    source: 'v3_rejection',
    claimId: item.claimId,
    challengeText: item.challengeText,
    status: item.rejectionType,
    challengerModel: item.challengerModel,
    challengeScore: normalizeScore(item.challengerSelfScore, null),
    challengeValidityScore: normalizeScore(item.challengerSelfScore, null),
    challengeSeverityScore: null,
    riskImpactScore: null,
    reason: item.reason,
  })));

  return [...admitted, ...ledgerChallenges, ...rejected];
}

function buildTruthScoreCalculation({ finalAggregation, overallPriorSupport, eventIndictmentRoom }) {
  const calculation = finalAggregation?.truthScoreCalculation || {};
  return {
    version: calculation.version,
    priorSupportScore: overallPriorSupport?.priorSupportScore ?? calculation.priorAverage ?? null,
    modelFinalScores: finalAggregation?.modelVerdicts?.map((item) => ({ model: item.model, finalScore: item.finalScore })) || [],
    modelMedianScore: calculation.modelMedianScore ?? finalAggregation?.rawModelMedianScore ?? null,
    riskPenalty: calculation.riskPenalty ?? null,
    disagreementPenalty: calculation.disagreementPenalty ?? null,
    evidencePenalty: calculation.evidencePenalty ?? null,
    deterministicScore: calculation.deterministicScore ?? null,
    blendedScore: calculation.blendedScore ?? null,
    verificationConfidence: finalAggregation?.verificationConfidence ?? calculation.verificationConfidence,
    reliabilityApplied: Boolean(finalAggregation?.reliabilityApplied),
    reliabilityCap: finalAggregation?.reliabilityCap,
    reliabilityFloor: finalAggregation?.reliabilityFloor,
    rawTruthScore: finalAggregation?.rawTruthScore ?? finalAggregation?.finalTruthScore,
    finalTruthScore: finalAggregation?.finalTruthScore,
    finalVerdict: finalAggregation?.finalVerdict,
    claims: calculation.claims || [],
    ledgerStatuses: (calculation.claims || []).map((claim) => ({ claimId: claim.claimId, ledgerStatus: claim.ledgerStatus, canonicalSource: claim.canonicalSource })),
    topCorrectSlots: calculation.topCorrectSlots || [],
    topIncorrectSlots: calculation.topIncorrectSlots || [],
    topIncompleteSlots: calculation.topIncompleteSlots || [],
    topUnverifiedSlots: calculation.topUnverifiedSlots || [],
    scoreLedger: calculation.scoreLedger || [],
    calibrationWarnings: calculation.calibrationWarnings || [],
    indictmentCount: eventIndictmentRoom?.entries?.length ?? finalAggregation?.inputSummary?.indictmentEntryCount ?? 0,
    formula: calculation.formula || 'finalTruthScore = reliabilityGate(blend(deterministic evidence/risk score, model median final score))',
  };
}

function normalizeScore(value, fallback = 0) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}
