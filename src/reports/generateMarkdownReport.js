import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function generateMarkdownReport(report) {
  const lines = [];
  lines.push('# Gonka Truth Agent Verification Report');
  lines.push('');
  lines.push('## Summary');
  lines.push(`- Report ID: ${report.id}`);
  lines.push(`- Created At: ${report.createdAt}`);
  lines.push(`- Truth Score: ${report.truthScore}`);
  lines.push(`- Verdict: ${report.overallVerdict}`);
  lines.push(`- Summary: ${report.summary}`);
  lines.push('');

  lines.push('## Input');
  lines.push(`- Type: ${report.input.inputType}`);
  lines.push(`- Raw Input: ${report.input.rawInput}`);
  if (report.input.sourceUrl) lines.push(`- Source URL: ${report.input.sourceUrl}`);
  if (report.input.sourceDomain) lines.push(`- Source Domain: ${report.input.sourceDomain}`);
  lines.push('');

  for (const claimReport of report.claims) {
    lines.push(`## Claim ${claimReport.claim.id}`);
    lines.push(`- Text: ${claimReport.claim.text}`);
    lines.push(`- Category: ${claimReport.claim.category}`);
    lines.push(`- Importance: ${claimReport.claim.importance}`);
    lines.push(`- Truth Score: ${claimReport.truthScore}`);
    lines.push(`- Verdict: ${claimReport.verdict}`);
    lines.push(`- Claim Hash: ${claimReport.claim.hash}`);
    lines.push('');

    lines.push('### Evidence Room');
    if (claimReport.evidenceRoom.evidences.length === 0) {
      lines.push('- No evidence was collected.');
    } else {
      for (const evidence of claimReport.evidenceRoom.evidences) {
        lines.push(`- ${evidence.id}: [${evidence.title}](${evidence.url})`);
        lines.push(`  - Domain: ${evidence.domain}`);
        lines.push(`  - Type: ${evidence.sourceType}`);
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
        lines.push(`  - Mode: ${challenge.failureMode}`);
        lines.push(`  - Score: ${challenge.score}`);
        lines.push(`  - Status: ${challenge.status}`);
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
        lines.push(`  - Reasoning: ${rebuttal.reasoning}`);
        lines.push(`  - Request ID: ${rebuttal.requestId || 'requestIdUnavailable'}`);
      }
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

    lines.push('### Why Not Higher');
    for (const reason of claimReport.whyNotHigher) lines.push(`- ${reason}`);
    lines.push('');

    lines.push('### Why Not Lower');
    for (const reason of claimReport.whyNotLower) lines.push(`- ${reason}`);
    lines.push('');
  }

  lines.push('## Gonka Request IDs');
  const traces = report.audit.modelTraces || [];
  if (traces.length === 0) {
    lines.push('- No model traces recorded.');
  } else {
    for (const trace of traces) {
      lines.push(`- ${trace.role}: ${trace.requestId || 'requestIdUnavailable'} (${trace.model})`);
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
