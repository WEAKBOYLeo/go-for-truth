import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function generateMarkdownReport(report) {
  const lines = [];
  lines.push('# Gonka Truth Agent Verification Report');
  lines.push('');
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

  lines.push('## Input');
  lines.push(`- Type: ${report.input.inputType}`);
  lines.push(`- Raw Input: ${report.input.rawInput}`);
  if (report.input.sourceUrl) lines.push(`- Source URL: ${report.input.sourceUrl}`);
  if (report.input.sourceDomain) lines.push(`- Source Domain: ${report.input.sourceDomain}`);
  if (report.input.article) {
    lines.push(`- Article Extracted By: ${report.input.article.extractedBy}`);
    if (report.input.article.title) lines.push(`- Article Title: ${report.input.article.title}`);
    if (report.input.article.publishedAt) lines.push(`- Article Published At: ${report.input.article.publishedAt}`);
  }
  lines.push('');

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
    lines.push(`- Category: ${claimReport.claim.category}`);
    lines.push(`- Importance: ${claimReport.claim.importance}`);
    lines.push(`- Atomicity: ${claimReport.claimQuality?.atomicity || claimReport.claim.atomicity || 'unknown'}`);
    lines.push(`- Checkability: ${claimReport.claimQuality?.checkability ?? claimReport.claim.checkability ?? 'unknown'}`);
    if (claimReport.claimQuality?.ambiguityWarnings?.length) lines.push(`- Ambiguity: ${claimReport.claimQuality.ambiguityWarnings.join(', ')}`);
    lines.push(`- Truth Score: ${claimReport.truthScore}`);
    lines.push(`- Verdict: ${claimReport.verdict}`);
    if (claimReport.verdictModifiers?.length) lines.push(`- Verdict Modifiers: ${claimReport.verdictModifiers.join(', ')}`);
    lines.push(`- Claim Hash: ${claimReport.claim.hash}`);
    lines.push('');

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
    lines.push('');

    lines.push('### Evidence Room');
    if (claimReport.evidenceRoom.evidences.length === 0) {
      lines.push('- No evidence was collected.');
    } else {
      for (const evidence of claimReport.evidenceRoom.evidences) {
        lines.push(`- ${evidence.id}: [${evidence.title}](${evidence.url})`);
        lines.push(`  - Domain: ${evidence.domain}`);
        lines.push(`  - Type/Tier: ${evidence.sourceType} / ${evidence.sourceTier || 'unknown'}`);
        lines.push(`  - Relation: ${evidence.relation}${typeof evidence.relationScore === 'number' ? ` (${evidence.relationScore})` : ''}`);
        if (typeof evidence.qualityScore === 'number') lines.push(`  - Quality: ${evidence.qualityScore}`);
        if (evidence.relationRationale) lines.push(`  - Relation Rationale: ${evidence.relationRationale}`);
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
        lines.push(`  - Hypothesis If False: ${challenge.hypothesisIfFalse || 'n/a'}`);
        lines.push(`  - Evidence Assessment: ${challenge.evidenceAssessment || 'n/a'}`);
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
        lines.push(`  - Missing Evidence: ${(rebuttal.missingEvidence || []).join('; ') || 'none'}`);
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
        lines.push(`  - Expected Resolution: ${plan.expectedResolution}`);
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
        if (point.impactOnScore !== undefined) lines.push(`  - Impact On Score: ${point.impactOnScore}`);
      }
    }
    lines.push('');

    lines.push('### Score Breakdown');
    const components = claimReport.scoreBreakdown?.components || claimReport.components;
    if (components) {
      for (const [key, value] of Object.entries(components)) lines.push(`- ${key}: ${value}`);
    }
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
      lines.push(`- ${trace.role}: ${trace.requestId || 'requestIdUnavailable'} (${trace.provider ? `${trace.provider}/` : ''}${trace.model})`);
    }
  }
  lines.push('');

  lines.push('## Audit Hashes');
  lines.push(`- Report Hash: ${report.audit.reportHash}`);
  for (const hash of report.audit.claimHashes) lines.push(`- Claim Hash: ${hash}`);
  for (const hash of report.audit.evidenceRoomHashes) lines.push(`- Evidence Room Hash: ${hash}`);
  for (const hash of report.audit.challengeLedgerHashes) lines.push(`- Challenge Ledger Hash: ${hash}`);
  lines.push('');

  lines.push('## Warnings');
  if (report.warnings.length === 0) {
    lines.push('- None');
  } else {
    for (const warning of report.warnings) lines.push(`- ${warning}`);
  }
  lines.push('');

  return `${lines.join('\n')}\n`;
}

export async function writeMarkdownReport(report, reportsDir) {
  await mkdir(reportsDir, { recursive: true });
  const path = join(reportsDir, `${report.id}.md`);
  await writeFile(path, generateMarkdownReport(report), 'utf8');
  return path;
}

function appendEvidenceProfile(lines, profile) {
  if (!profile) {
    lines.push('- No evidence profile available.');
    return;
  }
  lines.push(`- Evidence Count: ${profile.evidenceCount}`);
  lines.push(`- Support / Refute / Context / Unknown: ${profile.supportCount} / ${profile.refuteCount} / ${profile.contextCount} / ${profile.unknownCount}`);
  lines.push(`- Primary Sources: ${profile.primarySourceCount}`);
  lines.push(`- Independent Domains: ${profile.independentDomainCount}`);
  lines.push(`- Average Quality: ${profile.averageQualityScore}`);
  lines.push(`- Conflict Level: ${profile.conflictLevel}`);
  lines.push(`- Freshness: ${profile.freshnessSummary}`);
  lines.push(`- Source Types: ${JSON.stringify(profile.sourceTypeDistribution || {})}`);
}
