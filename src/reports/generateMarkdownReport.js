import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function generateMarkdownReport(report) {
  const lines = [];
  lines.push('# Gonka Truth Agent V4 Verification Report');
  lines.push('');
  lines.push('## Degradation Status');
  lines.push(`- Overall Mode: ${report.degradationStatus?.overallMode || 'unknown'}`);
  lines.push(`- JSON Repairs: ${report.degradationStatus?.jsonRepairCount ?? 0}`);
  if (report.degradationStatus?.degradedCalls?.length) {
    for (const call of report.degradationStatus.degradedCalls) lines.push(`- Degraded: ${call.role} / ${call.model} — ${call.reason} (${call.fallbackUsed})`);
  } else {
    lines.push('- Degraded Calls: none');
  }
  lines.push('');

  if (report.reliabilityStatus) {
    lines.push('## Reliability Gate');
    lines.push(`- Level: ${report.reliabilityStatus.level}`);
    lines.push(`- Verdict Reliability: ${report.reliabilityStatus.verdictReliability}`);
    lines.push(`- Score Cap: ${report.reliabilityStatus.scoreCap}`);
    lines.push(`- Confidence Cap: ${report.reliabilityStatus.confidenceCap}`);
    if (report.finalAggregation?.rawTruthScore !== undefined) lines.push(`- Raw Truth Score: ${report.finalAggregation.rawTruthScore}`);
    lines.push(`- Public Truth Score: ${report.truthScore}`);
    lines.push(`- Retrieval: ok=${report.reliabilityStatus.retrieval?.okQueries ?? 0}, empty=${report.reliabilityStatus.retrieval?.emptyQueries ?? 0}, failed=${report.reliabilityStatus.retrieval?.failedQueries ?? 0}`);
    lines.push(`- Model Calls: total=${report.reliabilityStatus.model?.totalCalls ?? 0}, fallback=${report.reliabilityStatus.model?.fallbackCalls ?? 0}, timeout=${report.reliabilityStatus.model?.timeoutCalls ?? 0}, requestIdMissing=${report.reliabilityStatus.model?.requestIdMissingCalls ?? 0}`);
    if (report.reliabilityStatus.reasons?.length) for (const reason of report.reliabilityStatus.reasons) lines.push(`- Reason: ${reason}`);
    lines.push('');
  }

  lines.push('## Summary');
  lines.push(`- Schema Version: ${report.schemaVersion || 'v1'}`);
  lines.push(`- Report ID: ${report.id}`);
  lines.push(`- Created At: ${report.createdAt}`);
  lines.push(`- Run Mode: ${report.runMode || 'unknown'}`);
  lines.push(`- Search Mode: ${report.searchMode || 'unknown'}`);
  lines.push(`- Truth Score: ${report.truthScore}`);
  lines.push(`- Verdict: ${report.overallVerdict}`);
  lines.push(`- Summary: ${report.summary}`);
  lines.push('');

  if (report.compliance) {
    lines.push('## Competition Compliance');
    lines.push(`- Status: ${report.compliance.status}`);
    lines.push(`- All AI Calls Via Gonka: ${report.compliance.allAiCallsViaGonka}`);
    lines.push(`- All Successful Calls Have Request ID: ${report.compliance.allSuccessfulCallsHaveRequestId}`);
    lines.push(`- Real-time Search Executed: ${report.compliance.realTimeSearchExecuted}`);
    for (const reason of report.compliance.reasons || []) lines.push(`- Reason: ${reason}`);
    lines.push('');
  }

  if (report.inferenceSteps?.length) {
    lines.push('## Gonka Inference Steps');
    for (const step of report.inferenceSteps) lines.push(`- ${step.stepId}: ${step.stageLabel || step.stage} / ${step.role} / ${step.model} / ${step.status} / Request ID=${step.requestId || 'unavailable'} / ${step.latencyMs ?? 'n/a'}ms`);
    lines.push('');
  }

  if (report.gonkaNetwork) {
    lines.push('## Gonka Network');
    lines.push(`- Router: ${report.gonkaNetwork.router}`);
    lines.push(`- Models Used: ${(report.gonkaNetwork.modelsUsed || []).join(', ') || 'none'}`);
    lines.push(`- Shards Hit: ${(report.gonkaNetwork.shardsHit || []).join(', ') || 'none'}`);
    lines.push(`- Total Requests: ${report.gonkaNetwork.totalRequests}`);
    lines.push(`- Total Tokens: ${report.gonkaNetwork.totalTokens}`);
    lines.push('');
  }

  appendRuntime(lines, report.runtime);
  appendInferenceReport(lines, report.inferenceReport);

  lines.push('## Input');
  lines.push(`- Type: ${report.input.inputType}`);
  lines.push(`- Raw Input: ${report.input.rawInput}`);
  if (report.input.sourceUrl) lines.push(`- Source URL: ${report.input.sourceUrl}`);
  if (report.input.sourceDomain) lines.push(`- Source Domain: ${report.input.sourceDomain}`);
  lines.push('');

  appendV3Protocol(lines, report);
  appendFinalAggregation(lines, report.finalAggregation);
  appendEventIndictmentRoom(lines, report.eventIndictmentRoom);


  if (report.eventEvidenceIndex) {
    lines.push('## Event Evidence Index');
    lines.push(`- Schema: ${report.eventEvidenceIndex.schemaVersion}`);
    lines.push(`- Evidence Count: ${report.eventEvidenceIndex.evidences?.length || 0}`);
    lines.push(`- Claim Links: ${report.eventEvidenceIndex.claimLinks?.length || 0}`);
    lines.push(`- Index Hash: ${report.eventEvidenceIndex.indexHash}`);
    const policy = report.eventEvidenceIndex.sourcePolicySummary || {};
    lines.push(`- Source Policy Summary: official=${policy.officialCount || 0}, factCheck=${policy.factCheckCount || 0}, onchain=${policy.onchainCount || 0}, security=${policy.securityCount || 0}, snippetOnly=${policy.snippetOnlyCount || 0}, extractionFailed=${policy.extractionFailureCount || 0}`);
    for (const evidence of report.eventEvidenceIndex.evidences || []) {
      lines.push(`- ${evidence.id}: [${evidence.title}](${evidence.canonicalUrl})`);
      lines.push(`  - Domain/Type: ${evidence.domain} / ${evidence.sourceType}`);
      lines.push(`  - Content Hash: ${evidence.extraction?.contentHash || 'n/a'}`);
      lines.push(`  - Extraction: ${evidence.extraction?.status || 'unknown'} via ${evidence.extraction?.extractor || 'unknown'}`);
      if (evidence.excerpts?.[0]) lines.push(`  - Excerpt ${evidence.excerpts[0].id}: ${evidence.excerpts[0].text}`);
      const links = (report.eventEvidenceIndex.claimLinks || []).filter((link) => link.evidenceId === evidence.id).map((link) => `${link.claimId}:${link.relation}/${link.relevanceGate}`);
      lines.push(`  - Claim Links: ${links.join(', ') || 'none'}`);
    }
    lines.push('');
  }

  if (report.globalEvidenceSummary) {
    lines.push('## Global Evidence Summary');
    appendEvidenceProfile(lines, report.globalEvidenceSummary);
    lines.push('');
  }

  if (report.convergenceSummary) {
    lines.push('## Convergence Summary');
    lines.push(`- Total Rounds: ${report.convergenceSummary.totalRounds}`);
    lines.push(`- Follow-up Searches: ${report.convergenceSummary.totalFollowUpSearches}`);
    lines.push(`- Unresolved High-risk Count: ${report.convergenceSummary.unresolvedHighRiskCount}`);
    lines.push(`- Stop Reasons: ${(report.convergenceSummary.stopReasons || []).join(', ') || 'none'}`);
    lines.push('');
  }

  for (const claimReport of report.claims) {
    lines.push(`## Claim ${claimReport.claim.id}`);
    lines.push(`- Text: ${claimReport.claim.text}`);
    lines.push(`- Chinese Claim: ${claimReport.claim.textZh || claimReport.claim.text}`);
    lines.push(`- English Claim: ${claimReport.claim.textEn || claimReport.claim.text}`);
    lines.push(`- Claim Type / Mode / Knowledge Domain: ${claimReport.claim.claimType || 'current_news'} / ${claimReport.claim.claimMode || 'current_event'} / ${claimReport.claim.knowledgeDomain || 'news'}`);
    lines.push(`- Translation Alignment: ${claimReport.claim.translationAlignment || 'unchecked'}`);
    lines.push(`- Reference Time: ${claimReport.claim.referenceTime || 'n/a'}`);
    lines.push(`- Temporal Expression: ${claimReport.claim.temporalExpression || 'n/a'}`);
    if (claimReport.claim.resolvedTimeRange) lines.push(`- Resolved Time Range: ${claimReport.claim.resolvedTimeRange.start || 'open'} → ${claimReport.claim.resolvedTimeRange.end || 'open'} (${claimReport.claim.resolvedTimeRange.basis})`);
    lines.push(`- Category: ${claimReport.claim.category}`);
    lines.push(`- Importance: ${claimReport.claim.importance}`);
    lines.push(`- Atomicity: ${claimReport.claimQuality?.atomicity || claimReport.claim.atomicity || 'unknown'}`);
    lines.push(`- Checkability: ${claimReport.claimQuality?.checkability ?? claimReport.claim.checkability ?? 'unknown'}`);
    if (claimReport.claimQuality?.ambiguityWarnings?.length) lines.push(`- Ambiguity: ${claimReport.claimQuality.ambiguityWarnings.join(', ')}`);
    lines.push(`- Prior Support Score: ${claimReport.priorSupportScore ?? 'n/a'}`);
    lines.push(`- Prior Support Band: ${claimReport.priorSupportBand?.label || 'n/a'}`);
    lines.push(`- Prior Support Verdict: ${claimReport.priorSupportVerdict || 'n/a'}`);
    if (claimReport.semanticTruthScore) {
      lines.push(`- Semantic Truth Score: ${claimReport.semanticTruthScore.claimScore}`);
      lines.push(`- Semantic Version: ${claimReport.semanticTruthScore.version}`);
      lines.push(`- Verification Confidence: ${claimReport.semanticTruthScore.verificationConfidence}`);
    }
    if (claimReport.verdictModifiers?.length) lines.push(`- Verdict Modifiers: ${claimReport.verdictModifiers.join(', ')}`);
    lines.push(`- Claim Hash: ${claimReport.claim.hash}`);
    lines.push('');

    appendSemanticLedger(lines, claimReport.semanticTruthScore);

    appendConsensus(lines, claimReport.modelConsensus);

    lines.push('### Query Plan');
    if (!claimReport.queryPlan?.queries?.length) {
      lines.push('- No query plan recorded.');
    } else {
      lines.push(`- Rationale: ${claimReport.queryPlan.rationale}`);
      lines.push(`- Budget: initial=${claimReport.queryPlan.budget.initial}, followUp=${claimReport.queryPlan.budget.followUp}`);
      for (const query of claimReport.queryPlan.queries) {
        lines.push(`- ${query.id}: ${query.query}`);
        lines.push(`  - Type: ${query.type}`);
        lines.push(`  - Expected Evidence: ${query.expectedEvidenceType}`);
      }
    }
    lines.push('');

    lines.push('### Evidence Quality Profile');
    appendEvidenceProfile(lines, claimReport.evidenceQualityProfile || claimReport.evidenceRoom.evidenceQualityProfile);
    lines.push(`- Admission Policy: ${claimReport.evidenceRoom.admissionPolicy || 'unknown'}`);
    lines.push(`- Rejected by Information Screening: ${claimReport.evidenceRoom.rejectedEvidenceCount || 0}`);
    lines.push(`- Supporting / Refuting: ${(claimReport.evidenceRoom.supportingEvidence || []).length} / ${(claimReport.evidenceRoom.refutingEvidence || []).length}`);
    lines.push(`- Strong Support Obligations: ${(claimReport.evidenceRoom.strongSupportObligations || []).length}`);
    lines.push('');

    lines.push('### Information Screening');
    for (const screening of claimReport.evidenceRoom.screeningLog || []) {
      lines.push(`- ${screening.type}: candidates=${screening.candidateCount}, selected=${screening.selectedCount}, rejected=${screening.rejectedCount}, limit=${screening.selectionLimit}`);
      lines.push(`  - Model: ${screening.model || 'n/a'}`);
      if (screening.hypothesis) lines.push(`  - Hypothesis: ${screening.hypothesis}`);
      if (screening.queryReason) lines.push(`  - Query Reason: ${screening.queryReason}`);
      if (screening.requestId) lines.push(`  - Request ID: ${screening.requestId}`);
    }
    lines.push('');

    if (claimReport.claimEvidenceView) {
      lines.push('### Claim Evidence View');
      lines.push(`- Event Evidence Index: ${claimReport.claimEvidenceView.eventEvidenceIndexId}`);
      lines.push(`- Event Evidence Index Hash: ${claimReport.claimEvidenceView.eventEvidenceIndexHash}`);
      lines.push(`- Evidence IDs: ${(claimReport.claimEvidenceView.evidenceIds || []).join(', ') || 'none'}`);
      lines.push(`- View Hash: ${claimReport.claimEvidenceView.viewHash}`);
      lines.push('');
    }

    lines.push('### Evidence Room');
    if (claimReport.evidenceRoom.evidences.length === 0) {
      lines.push('- No evidence was collected.');
    } else {
      for (const evidence of claimReport.evidenceRoom.evidences) {
        lines.push(`- ${evidence.id}: [${evidence.title}](${evidence.url})`);
        lines.push(`  - Domain: ${evidence.domain}`);
        lines.push(`  - Type/Tier: ${evidence.sourceType} / ${evidence.sourceTier || 'unknown'}`);
        lines.push(`  - Reputation/Search Lane: ${evidence.reputationTier || 'standard'} / ${evidence.searchLane || 'open_web'}`);
        lines.push(`  - Trust Tier / Source Weight: ${evidence.trustTier || 'open_web'} / ${evidence.sourceWeight ?? 'unset'}`);
        if (evidence.authorityMedia) lines.push(`  - High-trust Source: ${evidence.authorityMedia.name} (${evidence.authorityMedia.region}, weight=${evidence.authorityMedia.credibilityWeight})`);
        lines.push(`  - Information Screening: ${evidence.relevanceScore ?? 'n/a'} (${evidence.relevanceGate || 'unknown'})`);
        if (evidence.selectionReason) lines.push(`  - Selection Reason: ${evidence.selectionReason}`);
        if (evidence.isListingPage) lines.push('  - Listing Page: true');
        lines.push(`  - Cluster: ${evidence.clusterId || 'n/a'}${evidence.duplicateOf ? ` duplicateOf=${evidence.duplicateOf}` : ''}`);
        lines.push(`  - Relation: ${evidence.relation}${typeof evidence.relationScore === 'number' ? ` (${evidence.relationScore})` : ''}`);
        if (typeof evidence.qualityScore === 'number') lines.push(`  - Quality: ${evidence.qualityScore}`);
        if (evidence.relationRationale) lines.push(`  - Relation Rationale: ${evidence.relationRationale}`);
        if (evidence.contentHash) lines.push(`  - Content Hash: ${evidence.contentHash}`);
        if (evidence.extraction) lines.push(`  - Extraction: ${evidence.extraction.status} via ${evidence.extraction.extractor}`);
        if (evidence.excerpts?.[0]) lines.push(`  - Excerpt: ${evidence.excerpts[0].text}`);
        lines.push(`  - Snippet: ${evidence.snippet || 'N/A'}`);
      }
    }
    lines.push(`- Room Hash: ${claimReport.evidenceRoom.roomHash}`);
    lines.push('');

    lines.push('### Challenge Ledger');
    if (claimReport.challengeLedger.challenges.length === 0) {
      lines.push('- No challenge was generated.');
    } else {
      for (const challenge of claimReport.challengeLedger.challenges) {
        lines.push(`- ${challenge.id}: ${challenge.text}`);
        lines.push(`  - Source: ${challenge.source || 'unknown'}`);
        lines.push(`  - Mode/Target: ${challenge.failureMode} / ${challenge.targetField || 'overall'}`);
        lines.push(`  - Score/Impact: ${challenge.score} / ${challenge.impactOnScore ?? 'n/a'}`);
        lines.push(`  - Status: ${challenge.status}`);
        lines.push(`  - Required Evidence: ${(challenge.requiredEvidence || []).join('; ') || 'none'}`);
        lines.push(`  - Cited Evidence: ${challenge.citedEvidenceIds.join(', ') || 'none'}`);
      }
    }
    lines.push(`- Ledger Hash: ${claimReport.challengeLedger.ledgerHash}`);
    lines.push('');

    lines.push('### Rebuttals');
    if (claimReport.challengeLedger.rebuttals.length === 0) {
      lines.push('- No rebuttal was generated.');
    } else {
      for (const rebuttal of claimReport.challengeLedger.rebuttals) {
        lines.push(`- ${rebuttal.id} for ${rebuttal.challengeId}: ${rebuttal.position}`);
        lines.push(`  - Confidence: ${rebuttal.confidence}`);
        lines.push(`  - Evidence Sufficiency: ${rebuttal.evidenceSufficiency || 'unknown'}`);
        lines.push(`  - Recommended Status: ${rebuttal.recommendedStatus || 'unknown'}`);
        lines.push(`  - Remaining Uncertainty: ${rebuttal.remainingUncertainty || 'n/a'}`);
        lines.push(`  - Reasoning: ${rebuttal.reasoning}`);
        lines.push(`  - Request ID: ${rebuttal.requestId || 'requestIdUnavailable'}`);
      }
    }
    lines.push('');

    lines.push('### Follow-up Search');
    if (!claimReport.followUpSearchPlans?.length) {
      lines.push('- No follow-up search plan was executed.');
    } else {
      for (const plan of claimReport.followUpSearchPlans) {
        lines.push(`- Challenge: ${plan.challengeId}`);
        lines.push(`  - Rationale: ${plan.rationale}`);
        for (const query of plan.queries) lines.push(`  - ${query.id}: ${query.query} (${query.type})`);
      }
    }
    lines.push('');

    lines.push('### Convergence Trace');
    for (const round of claimReport.convergenceTrace?.rounds || []) {
      lines.push(`- Round ${round.round}: newEvidence=${round.newEvidenceCount}, unresolved=${round.unresolvedChallengeCount}, dismissed=${round.dismissedChallengeCount}, upheld=${round.upheldChallengeCount}, followUps=${round.followUpSearchCount || 0}, stop=${round.stopReason || 'continue'}`);
    }
    lines.push('');

    lines.push('### Suspicious Points');
    if (claimReport.challengeLedger.suspiciousPoints.length === 0) {
      lines.push('- No high-impact unresolved suspicious point remained.');
    } else {
      for (const point of claimReport.challengeLedger.suspiciousPoints) {
        lines.push(`- ${point.challengeId}: ${point.text}`);
        lines.push(`  - Reason: ${point.reason}`);
        lines.push(`  - Risk Score: ${point.riskScore}`);
      }
    }
    lines.push('');

    appendClaimIndictmentRoom(lines, claimReport.indictmentRoom, claimReport.convergenceTraceV3);


    lines.push('### Score Breakdown');
    const components = claimReport.scoreBreakdown?.components || claimReport.components;
    if (components) for (const [key, value] of Object.entries(components)) lines.push(`- ${key}: ${value}`);
    if (claimReport.riskContributions?.length) {
      lines.push('- Risk Contributions:');
      for (const contribution of claimReport.riskContributions) lines.push(`  - ${contribution.type}${contribution.id ? ` ${contribution.id}` : ''}: ${contribution.impact} — ${contribution.description}`);
    }
    lines.push('');

    lines.push('### Why Not Higher');
    for (const reason of claimReport.whyNotHigher) lines.push(`- ${reason}`);
    lines.push('');

    lines.push('### Why Not Lower');
    for (const reason of claimReport.whyNotLower) lines.push(`- ${reason}`);
    lines.push('');
  }

  lines.push('## Model Request IDs');
  const traces = report.audit.modelTraces || [];
  if (traces.length === 0) {
    lines.push('- No model traces recorded.');
  } else {
    for (const trace of traces) {
      lines.push(`- ${trace.role}: ${trace.requestId || 'requestIdUnavailable'} (${trace.provider ? `${trace.provider}/` : ''}${trace.model}) shard=${trace.shardId || 'n/a'} latencyMs=${trace.latencyMs ?? 'n/a'} fallback=${Boolean(trace.fallback)}`);
    }
  }
  lines.push('');

  lines.push('## Audit Hashes');
  lines.push(`- Report Hash: ${report.audit.reportHash}`);
  if (report.audit.eventEvidenceIndexHash) lines.push(`- Event Evidence Index Hash: ${report.audit.eventEvidenceIndexHash}`);
  for (const hash of report.audit.contentHashes || []) lines.push(`- Content Hash: ${hash}`);
  for (const hash of report.audit.excerptHashes || []) lines.push(`- Excerpt Hash: ${hash}`);
  for (const hash of report.audit.claimEvidenceViewHashes || []) lines.push(`- Claim Evidence View Hash: ${hash}`);
  for (const hash of report.audit.claimHashes) lines.push(`- Claim Hash: ${hash}`);
  for (const hash of report.audit.evidenceRoomHashes) lines.push(`- Evidence Room Hash: ${hash}`);
  for (const hash of report.audit.challengeLedgerHashes) lines.push(`- Challenge Ledger Hash: ${hash}`);
  for (const hash of report.audit.indictmentRoomHashes || []) lines.push(`- V3 Indictment Room Hash: ${hash}`);
  if (report.audit.onChainAnchor) {
    lines.push('');
    lines.push('## On-chain / Timestamp Anchor');
    lines.push(`- Method: ${report.audit.onChainAnchor.method}`);
    lines.push(`- Status: ${report.audit.onChainAnchor.status || 'recorded'}`);
    lines.push(`- Anchored At: ${report.audit.onChainAnchor.anchoredAt}`);
    if (report.audit.onChainAnchor.txHash) lines.push(`- Tx Hash: ${report.audit.onChainAnchor.txHash}`);
    if (report.audit.onChainAnchor.explorerUrl) lines.push(`- Explorer: ${report.audit.onChainAnchor.explorerUrl}`);
    if (report.audit.onChainAnchor.timestampProof) lines.push(`- Timestamp Proof: ${report.audit.onChainAnchor.timestampProof}`);
    if (report.audit.onChainAnchor.note) lines.push(`- Note: ${report.audit.onChainAnchor.note}`);
  }
  lines.push('');

  lines.push('## Warnings');
  if (report.warnings.length === 0) lines.push('- None');
  else for (const warning of report.warnings) lines.push(`- ${warning}`);
  lines.push('');

  return `${lines.join('\n')}\n`;
}

export async function writeMarkdownReport(report, reportsDir) {
  await mkdir(reportsDir, { recursive: true });
  const path = join(reportsDir, `${report.id}.md`);
  await writeFile(path, generateMarkdownReport(report), 'utf8');
  return path;
}

function appendConsensus(lines, consensus) {
  lines.push('### Model Consensus');
  if (!consensus) {
    lines.push('- No model consensus recorded.');
    lines.push('');
    return;
  }
  lines.push(`- Agreement: ${consensus.agreementLevel}`);
  lines.push(`- Consensus Score: ${consensus.consensusScore}`);
  lines.push(`- Score Gap: ${consensus.maxScoreGap}`);
  lines.push(`- Verdict Distance: ${consensus.verdictDistance}`);
  lines.push(`- Note: ${consensus.consensusNote}`);
  for (const result of consensus.verifierResults || []) {
    lines.push(`- ${result.role}: ${result.model}`);
    lines.push(`  - Verdict/Score/Confidence: ${result.verdict} / ${result.score} / ${result.confidence}`);
    lines.push(`  - Request ID: ${result.gonkaRequestId || 'requestIdUnavailable'}`);
    lines.push(`  - Shard ID: ${result.shardId || 'n/a'}`);
    lines.push(`  - Cited Evidence: ${(result.citedEvidenceIds || []).join(', ') || 'none'}`);
    lines.push(`  - Reasoning: ${result.reasoning}`);
  }
  lines.push('');
}

function appendEvidenceProfile(lines, profile) {
  if (!profile) {
    lines.push('- No evidence profile available.');
    return;
  }
  lines.push(`- Evidence Count: ${profile.evidenceCount}`);
  lines.push(`- Support / Refute / Context / Unknown: ${profile.supportCount} / ${profile.refuteCount} / ${profile.contextCount} / ${profile.unknownCount}`);
  lines.push(`- Primary Sources: ${profile.primarySourceCount}`);
  lines.push(`- Independent Clusters/Domains: ${profile.independentDomainCount}`);
  lines.push(`- Duplicates Clustered: ${profile.duplicateCount || 0}`);
  lines.push(`- Low Relevance: ${profile.lowRelevanceCount || 0}`);
  lines.push(`- Average Quality: ${profile.averageQualityScore}`);
  lines.push(`- Average Relevance: ${profile.averageRelevanceScore ?? 'n/a'}`);
  lines.push(`- Conflict Level: ${profile.conflictLevel}`);
  lines.push(`- Freshness: ${profile.freshnessSummary}`);
  lines.push(`- Source Types: ${JSON.stringify(profile.sourceTypeDistribution || {})}`);
}


function appendV3Protocol(lines, report) {
  if (!report.v3Protocol) return;
  lines.push('## V3 Adversarial Protocol');
  lines.push(`- Self-veto Threshold: ${report.v3Protocol.selfVetoThreshold}`);
  lines.push(`- Jury Admission Threshold: ${report.v3Protocol.juryAdmissionThreshold}`);
  lines.push(`- Challenge Intensity: ${report.v3Protocol.challengeIntensity || 'unknown'}`);
  lines.push(`- Max Challenge Cycles: ${report.v3Protocol.maxChallengeCycles}`);
  lines.push(`- Challenge Search Cycles: ${report.v3Protocol.challengeSearchCycles ?? 0}`);
  lines.push(`- Stop Condition: ${report.v3Protocol.stopCondition || 'unknown'}`);
  lines.push(`- Protocol Degradations: ${(report.degradationStatus?.v3ProtocolDegradations || []).join(', ') || 'none'}`);
  for (const participant of report.v3Protocol.participants || []) {
    lines.push(`- ${participant.label}: ${participant.model || 'unknown'} (${participant.realIdentity === false ? 'simulated seat' : 'real seat'})`);
  }
  lines.push('');
}

function appendFinalAggregation(lines, finalAggregation) {
  if (!finalAggregation) return;
  lines.push('## V3 Final Aggregation');
  lines.push(`- Final Truth Score: ${finalAggregation.finalTruthScore}`);
  lines.push(`- Truth Band: ${finalAggregation.finalTruthBand?.label || 'n/a'} (${finalAggregation.finalTruthBand?.zhLabel || 'n/a'})`);
  lines.push(`- Final Verdict: ${finalAggregation.finalVerdict}`);
  if (finalAggregation.verificationConfidence !== undefined) lines.push(`- Verification Confidence: ${finalAggregation.verificationConfidence}`);
  if (finalAggregation.truthScoreCalculation?.version) lines.push(`- Truth Score Calculation Version: ${finalAggregation.truthScoreCalculation.version}`);
  lines.push(`- Agreement Level: ${finalAggregation.agreementLevel}`);
  lines.push(`- Indictment Entry Count: ${finalAggregation.inputSummary?.indictmentEntryCount ?? 0}`);
  lines.push(`- Max Risk Impact: ${finalAggregation.indictmentRiskSummary?.maxRiskImpactScore ?? 0}`);
  lines.push(`- Average Risk Impact: ${finalAggregation.indictmentRiskSummary?.averageRiskImpactScore ?? 0}`);
  for (const verdict of finalAggregation.modelVerdicts || []) {
    lines.push(`- ${verdict.model}: ${verdict.finalScore}`);
    lines.push(`  - Reason: ${verdict.summaryReasonClaim}`);
  }
  lines.push('');
}

function appendEventIndictmentRoom(lines, room) {
  if (!room) return;
  lines.push('## V3 Event Indictment Room');
  lines.push(`- Entries: ${(room.entries || []).length}`);
  lines.push(`- Rejections: ${(room.rejections || []).length}`);
  lines.push(`- Meta-Verdicts: ${(room.metaVerdicts || []).length}`);
  lines.push(`- Room Hash: ${room.roomHash || 'n/a'}`);
  for (const entry of room.entries || []) {
    lines.push(`- ${entry.id} (${entry.claimId}): ${entry.challengeText}`);
    lines.push(`  - Challenge Validity: ${entry.challengeValidityScore ?? 'n/a'} (challenger=${entry.challengerSelfScore}, juryAvg=${entry.jurorAvgScore})`);
    lines.push(`  - Challenge Severity: ${entry.challengeSeverityScore ?? entry.severity?.avgScore ?? 'n/a'} raw=${entry.rawChallengeSeverityScore ?? 'n/a'} scores=${(entry.severity?.scores || []).join(', ') || 'n/a'} disagreement=${entry.severity?.disagreement || 'n/a'}`);
    lines.push(`  - Strong-Support Attack: ${entry.falsificationStatus || 'unaddressed'} coverage=${entry.supportCoverage?.coverageRatio ?? 1} multiplier=${entry.supportObligationAdjustment?.severityMultiplier ?? 1}`);
    lines.push(`  - Target Evidence: ${(entry.targetEvidenceIds || []).join(', ') || 'none'}`);
    lines.push(`  - Risk Impact: ${entry.riskImpactScore ?? 'n/a'}`);
    lines.push(`  - Cited Evidence: ${(entry.citedEvidenceIds || []).join(', ') || 'none'}`);
  }
  lines.push('');
}

function appendClaimIndictmentRoom(lines, room, convergence) {
  lines.push('### V3 Indictment Room / Jury Trace');
  if (!room) {
    lines.push('- No V3 indictment room recorded.');
    lines.push('');
    return;
  }
  lines.push(`- Entries: ${(room.entries || []).length}`);
  lines.push(`- Rejections: ${(room.rejections || []).length}`);
  lines.push(`- Saturation Reached: ${Boolean(convergence?.saturationReached)}`);
  lines.push(`- Stopped By Hard Cap: ${Boolean(convergence?.stoppedByHardCap)}`);
  for (const round of convergence?.rounds || []) {
    lines.push(`- Round ${round.round}: ${round.challengerModel} -> ${round.outcome}${round.entryId ? ` (${round.entryId})` : ''}; supportCoverage=${round.supportCoverageRatio ?? 1}; falsification=${round.falsificationStatus || 'n/a'}`);
  }
  for (const rejection of room.rejections || []) {
    lines.push(`- Rejected ${rejection.rejectionType}: ${rejection.challengeText}`);
    lines.push(`  - Reason: ${rejection.reason}`);
  }
  lines.push('');
}


function appendInferenceReport(lines, inferenceReport) {
  if (!inferenceReport) return;
  lines.push('## Inference Report');
  lines.push(`- Time ID: ${inferenceReport.timeId}`);
  lines.push(`- Created At: ${inferenceReport.createdAt}`);
  lines.push(`- Object Text: ${inferenceReport.subjectText}`);
  lines.push(`- Total Reasoning Rounds: ${inferenceReport.reasoningRounds?.total ?? 0}`);
  lines.push(`- Evidence Review Rounds: ${inferenceReport.reasoningRounds?.evidenceReviewTotal ?? 0}`);
  lines.push(`- V3 Challenge/Jury Rounds: ${inferenceReport.reasoningRounds?.v3ChallengeJuryTotal ?? 0}`);
  lines.push('');

  lines.push('### Inference Evidence Room');
  if (!inferenceReport.evidenceRoom?.length) {
    lines.push('- No evidence recorded.');
  } else {
    for (const evidence of inferenceReport.evidenceRoom) {
      lines.push(`- ${evidence.id}: [${evidence.title || evidence.url}](${evidence.url})`);
      lines.push(`  - Domain/Type: ${evidence.domain || 'n/a'} / ${evidence.sourceType || 'n/a'}; quality=${evidence.qualityScore ?? 'n/a'}; relevance=${evidence.relevanceScore ?? 'n/a'}`);
      if (evidence.excerpt) lines.push(`  - Excerpt: ${String(evidence.excerpt).slice(0, 300)}`);
    }
  }
  lines.push('');

  lines.push('### Inference Challenges');
  if (!inferenceReport.challenges?.length) {
    lines.push('- No challenge recorded.');
  } else {
    for (const challenge of inferenceReport.challenges) {
      lines.push(`- ${challenge.id || challenge.source}: ${challenge.challengeText}`);
      lines.push(`  - Status: ${challenge.status || 'n/a'}; challenge=${challenge.challengeScore ?? 'n/a'}; validity=${challenge.challengeValidityScore ?? 'n/a'}; severity=${challenge.challengeSeverityScore ?? 'n/a'}; risk=${challenge.riskImpactScore ?? 'n/a'}`);
    }
  }
  lines.push('');

  const calc = inferenceReport.truthScoreCalculation || {};
  lines.push('### TruthScore Calculation');
  lines.push(`- Formula: ${calc.formula || 'n/a'}`);
  if (calc.version) lines.push(`- Version: ${calc.version}`);
  lines.push(`- Prior Support Score: ${calc.priorSupportScore ?? 'n/a'}`);
  lines.push(`- Model Median Score: ${calc.modelMedianScore ?? 'n/a'}`);
  lines.push(`- Risk Penalty: ${calc.riskPenalty ?? 'n/a'}`);
  lines.push(`- Disagreement Penalty: ${calc.disagreementPenalty ?? 'n/a'}`);
  lines.push(`- Evidence Penalty: ${calc.evidencePenalty ?? 'n/a'}`);
  lines.push(`- Deterministic Score: ${calc.deterministicScore ?? 'n/a'}`);
  lines.push(`- Raw Truth Score: ${calc.rawTruthScore ?? 'n/a'}`);
  lines.push(`- Final Truth Score: ${calc.finalTruthScore ?? 'n/a'}`);
  lines.push(`- Final Verdict: ${calc.finalVerdict ?? 'n/a'}`);
  if (calc.verificationConfidence !== undefined) lines.push(`- Verification Confidence: ${calc.verificationConfidence}`);
  appendSlotList(lines, 'Correct Slots', calc.topCorrectSlots || []);
  appendSlotList(lines, 'Incorrect Slots', calc.topIncorrectSlots || []);
  appendSlotList(lines, 'Incomplete Slots', calc.topIncompleteSlots || []);
  appendSlotList(lines, 'Unverified Slots', calc.topUnverifiedSlots || []);
  lines.push('');
}

function appendSemanticLedger(lines, semanticTruthScore) {
  if (!semanticTruthScore) return;
  lines.push('### Semantic Fact Accuracy Ledger');
  lines.push(`- Version: ${semanticTruthScore.version}`);
  lines.push(`- Claim Score: ${semanticTruthScore.claimScore}`);
  lines.push(`- Verdict: ${semanticTruthScore.verdict}`);
  lines.push(`- Ledger Status: ${semanticTruthScore.ledgerStatus}`);
  lines.push(`- Canonical Source: ${semanticTruthScore.canonicalSource}`);
  if (semanticTruthScore.canonicalFact) lines.push(`- Canonical Fact: ${JSON.stringify(semanticTruthScore.canonicalFact)}`);
  if (semanticTruthScore.uncertaintyReasons?.length) lines.push(`- Uncertainty Reasons: ${semanticTruthScore.uncertaintyReasons.join(', ')}`);
  lines.push(`- Raw Semantic Accuracy: ${semanticTruthScore.rawSemanticAccuracyScore}`);
  lines.push(`- Coverage: ${semanticTruthScore.coverage}`);
  if (semanticTruthScore.capsApplied?.length) {
    lines.push('- Caps Applied:');
    for (const cap of semanticTruthScore.capsApplied) lines.push(`  - ${cap.slotType}/${cap.relation}: cap=${cap.cap}; ${cap.reason}`);
  }
  appendRawSlotList(lines, 'Claimed Slots', semanticTruthScore.claimedSlots || [], 'claimedValue');
  appendRawSlotList(lines, 'Canonical Slots', semanticTruthScore.canonicalSlots || [], 'canonicalValue');
  appendSlotList(lines, 'Aligned Correct Slots', semanticTruthScore.topCorrectSlots || []);
  appendSlotList(lines, 'Incorrect Slots', semanticTruthScore.topIncorrectSlots || []);
  appendSlotList(lines, 'Incomplete Slots', semanticTruthScore.topIncompleteSlots || []);
  appendSlotList(lines, 'Unverified Slots', semanticTruthScore.topUnverifiedSlots || []);
  lines.push('');
}

function appendRawSlotList(lines, title, slots, valueKey) {
  lines.push(`#### ${title}`);
  if (!slots.length) {
    lines.push('- none');
    return;
  }
  for (const slot of slots) {
    lines.push(`- ${slot.slotType}: ${JSON.stringify(slot[valueKey])}`);
    if (slot.rationale) lines.push(`  - Rationale: ${slot.rationale}`);
  }
}

function appendSlotList(lines, title, slots) {
  lines.push(`#### ${title}`);
  if (!slots.length) {
    lines.push('- none');
    return;
  }
  for (const slot of slots) {
    lines.push(`- ${slot.slotType}: ${slot.relation} (${slot.matchScore} × ${slot.weight} = ${slot.weightedContribution})`);
    lines.push(`  - Claimed: ${JSON.stringify(slot.claimedValue)}`);
    if (slot.canonicalValue !== undefined) lines.push(`  - Canonical: ${JSON.stringify(slot.canonicalValue)}`);
    lines.push(`  - Rationale: ${slot.rationale}`);
  }
}

function appendRuntime(lines, runtime) {
  if (!runtime) return;
  const budget = runtime.budget || {};
  const summary = runtime.stageSummary || {};
  lines.push('## Runtime Budget & Stage Timeline');
  lines.push(`- Challenge Intensity: ${budget.challengeIntensity || budget.mode || summary.budgetMode || 'unknown'}`);
  lines.push(`- Max Claims: ${budget.maxClaims ?? 'n/a'}`);
  lines.push(`- Initial Query Budget: ${budget.initialQueryBudget ?? 'n/a'}`);
  lines.push(`- Search Results Per Query: ${budget.searchResultsPerQuery ?? 'n/a'}`);
  lines.push(`- V3 Max Challenge Cycles: ${budget.v3MaxChallengeCycles ?? 'n/a'}`);
  lines.push(`- V3 Challenge Search Cycles: ${budget.v3ChallengeSearchCycles ?? 'n/a'}`);
  lines.push(`- V3 Required Saturation Cycles: ${budget.v3RequiredSaturationCycles ?? 'n/a'}`);
  lines.push(`- Search Calls Per Challenger: ${budget.v3MaxSearchCallsPerMetaVerdict ?? 'n/a'}`);
  lines.push(`- Total Recorded Stage Duration: ${summary.totalDurationMs ?? 0}ms`);
  lines.push(`- Timed Out Stages: ${(summary.timedOutStages || []).join(', ') || 'none'}`);
  lines.push(`- Errored Stages: ${(summary.erroredStages || []).join(', ') || 'none'}`);
  if ((summary.events || []).length) {
    lines.push('- Stage Events:');
    for (const event of summary.events) {
      lines.push(`  - ${event.stage}: ${event.status} ${event.durationMs ?? 0}ms timeout=${event.timeoutMs ?? 'n/a'}${event.metadata ? ` metadata=${JSON.stringify(event.metadata)}` : ''}${event.error ? ` error=${event.error}` : ''}`);
    }
  }
  lines.push('');
}
