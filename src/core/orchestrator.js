import { resolve } from 'node:path';
import { buildAuditRecord } from '../audit/hash.js';
import { extractClaims } from '../claims/extractClaims.js';
import { buildChallengeLedger } from '../challenge/challengeLedger.js';
import { generateChallenges } from '../challenge/generateChallenges.js';
import { reviewRebuttals } from '../challenge/reviewRebuttals.js';
import { loadConfig, validateRuntimeConfig } from '../config/env.js';
import { buildEvidenceRoom } from '../evidence/evidenceRoom.js';
import { createSearchProvider } from '../evidence/searchProvider.js';
import { createModelProvider } from '../gonka/gonkaClient.js';
import { normalizeInput } from '../input/normalizeInput.js';
import { writeJsonReport } from '../reports/generateJsonReport.js';
import { writeMarkdownReport } from '../reports/generateMarkdownReport.js';
import { scoreClaim, scoreOverall } from '../scoring/truthScore.js';
import { createReportId } from '../utils/ids.js';

export async function verify(commandInput, options = {}) {
  const config = loadConfig({ ...options, mock: commandInput.mock ?? options.mock });
  const warnings = validateRuntimeConfig(config);
  const traces = [];
  const createdAt = new Date().toISOString();
  const id = createReportId(new Date(createdAt));
  const reportsDir = resolve(options.cwd || process.cwd(), config.reportsDir);

  const input = await normalizeInput(commandInput);
  warnings.push(...input.warnings);

  const modelProvider = createModelProvider(config, warnings);
  const searchProvider = createSearchProvider(config, warnings);
  const claims = await extractClaims(input, modelProvider, traces, warnings);

  const claimReports = [];
  for (const claim of claims) {
    try {
      const evidenceRoom = await buildEvidenceRoom(claim, input, searchProvider, warnings);
      const challenges = await generateChallenges(claim, evidenceRoom, modelProvider, traces, warnings);
      const rebuttals = await reviewRebuttals(claim, challenges, evidenceRoom, modelProvider, traces, warnings);
      const challengeLedger = buildChallengeLedger(claim, challenges, rebuttals);
      const score = scoreClaim(claim, evidenceRoom, challengeLedger);
      claimReports.push({
        claim,
        evidenceRoom,
        challengeLedger,
        truthScore: score.truthScore,
        verdict: score.verdict,
        supportConfidence: score.supportConfidence,
        falseRisk: score.falseRisk,
        whyNotHigher: score.whyNotHigher,
        whyNotLower: score.whyNotLower,
      });
    } catch (error) {
      warnings.push(`Claim ${claim.id} failed: ${error.message}`);
    }
  }

  const overall = scoreOverall(claimReports);
  const reportWithoutAudit = {
    id,
    createdAt,
    input,
    claims: claimReports,
    overallVerdict: overall.verdict,
    truthScore: overall.truthScore,
    summary: overall.summary,
    whyNotHigher: overall.whyNotHigher,
    whyNotLower: overall.whyNotLower,
    warnings,
  };

  const report = {
    ...reportWithoutAudit,
    audit: buildAuditRecord(reportWithoutAudit, traces),
  };

  const jsonPath = await writeJsonReport(report, reportsDir);
  const markdownPath = await writeMarkdownReport(report, reportsDir);

  return {
    report,
    paths: {
      json: jsonPath,
      markdown: markdownPath,
    },
  };
}
