import { resolve } from 'node:path';
import { buildAuditRecord } from '../audit/hash.js';
import { assessClaimQuality } from '../claims/claimQuality.js';
import { extractClaims } from '../claims/extractClaims.js';
import { buildChallengeLedger } from '../challenge/challengeLedger.js';
import { generateChallenges } from '../challenge/generateChallenges.js';
import { reviewRebuttals } from '../challenge/reviewRebuttals.js';
import {
  buildFollowUpPlans,
  createConvergenceTrace,
  recordConvergenceRound,
  shouldRunFollowUp,
  summarizeConvergence,
} from '../convergence/convergenceController.js';
import { loadConfig, validateRuntimeConfig } from '../config/env.js';
import { appendEvidenceFromQueries, buildEvidenceRoom } from '../evidence/evidenceRoom.js';
import { createSearchProvider } from '../evidence/searchProvider.js';
import { createModelProvider } from '../gonka/gonkaClient.js';
import { normalizeInput } from '../input/normalizeInput.js';
import { planQueries } from '../query/planQueries.js';
import { writeJsonReport } from '../reports/generateJsonReport.js';
import { writeMarkdownReport } from '../reports/generateMarkdownReport.js';
import { buildGlobalEvidenceSummary, scoreClaim, scoreOverall } from '../scoring/truthScore.js';
import { createReportId } from '../utils/ids.js';

export async function verify(commandInput, options = {}) {
  const config = loadConfig({ ...options, mock: commandInput.mock ?? options.mock });
  const warnings = validateRuntimeConfig(config);
  const traces = [];
  const createdAt = new Date().toISOString();
  const id = createReportId(new Date(createdAt));
  const reportsDir = resolve(options.cwd || process.cwd(), config.reportsDir);

  const input = await normalizeInput(commandInput, config);
  warnings.push(...input.warnings);

  const modelProvider = createModelProvider(config, warnings);
  const searchProvider = createSearchProvider(config, warnings);
  const claims = await extractClaims(input, modelProvider, traces, warnings);

  const claimReports = [];
  for (const claim of claims) {
    try {
      const claimQuality = assessClaimQuality(claim);
      const claimForPlanning = { ...claim, ...claimQuality };
      const queryPlan = planQueries(claimForPlanning, input);
      const convergenceTrace = createConvergenceTrace(claim.id);
      const followUpSearchPlans = [];

      let evidenceRoom = await buildEvidenceRoom(claimForPlanning, input, searchProvider, warnings, queryPlan);
      let challenges = await generateChallenges(claimForPlanning, evidenceRoom, modelProvider, traces, warnings);
      let rebuttals = await reviewRebuttals(claimForPlanning, challenges, evidenceRoom, modelProvider, traces, warnings);
      let challengeLedger = buildChallengeLedger(claimForPlanning, challenges, rebuttals);

      recordConvergenceRound(convergenceTrace, buildRoundRecord({ round: 0, challengeLedger, newEvidenceCount: evidenceRoom.evidences.length }));

      const followUpDecision = shouldRunFollowUp({ round: 0, challengeLedger, evidenceRoom, maxRounds: 1 });
      if (followUpDecision.run) {
        const plans = buildFollowUpPlans(claimForPlanning, challengeLedger, evidenceRoom, {
          maxChallenges: 2,
          maxQueriesPerChallenge: 2,
        });
        followUpSearchPlans.push(...plans);

        let newEvidenceCount = 0;
        for (const followUpPlan of plans) {
          const nextRoom = await appendEvidenceFromQueries(evidenceRoom, claimForPlanning, followUpPlan, searchProvider);
          newEvidenceCount += Math.max(0, nextRoom.newEvidenceCount || 0);
          evidenceRoom = nextRoom;
        }

        if (newEvidenceCount > 0) {
          rebuttals = await reviewRebuttals(claimForPlanning, challenges, evidenceRoom, modelProvider, traces, warnings);
          challengeLedger = buildChallengeLedger(claimForPlanning, challenges, rebuttals);
        }

        const stopReason = newEvidenceCount > 0 ? 'max_rounds_reached_after_follow_up' : 'follow_up_found_no_new_evidence';
        recordConvergenceRound(convergenceTrace, buildRoundRecord({
          round: 1,
          challengeLedger,
          newEvidenceCount,
          followUpSearchCount: plans.reduce((sum, plan) => sum + plan.queries.length, 0),
          stopReason,
        }));
      } else {
        convergenceTrace.rounds[0].stopReason = followUpDecision.reason;
      }

      const score = scoreClaim(claimForPlanning, evidenceRoom, challengeLedger, claimQuality);
      claimReports.push({
        claim: { ...claim, ...claimQuality },
        claimQuality,
        queryPlan,
        followUpSearchPlans,
        evidenceRoom,
        evidenceQualityProfile: evidenceRoom.evidenceQualityProfile,
        challengeLedger,
        convergenceTrace,
        truthScore: score.truthScore,
        verdict: score.verdict,
        supportConfidence: score.supportConfidence,
        falseRisk: score.falseRisk,
        scoreBreakdown: score.scoreBreakdown,
        components: score.components,
        riskContributions: score.riskContributions,
        verdictModifiers: score.verdictModifiers,
        whyNotHigher: score.whyNotHigher,
        whyNotLower: score.whyNotLower,
      });
    } catch (error) {
      warnings.push(`Claim ${claim.id} failed: ${error.message}`);
    }
  }

  const overall = scoreOverall(claimReports);
  const reportWithoutAudit = {
    schemaVersion: 'v1-refine',
    id,
    createdAt,
    runMode: inferRunMode(config),
    searchMode: inferSearchMode(config),
    input,
    claims: claimReports,
    globalEvidenceSummary: buildGlobalEvidenceSummary(claimReports),
    convergenceSummary: summarizeConvergence(claimReports),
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

function buildRoundRecord({ round, challengeLedger, newEvidenceCount = 0, followUpSearchCount = 0, stopReason }) {
  return {
    round,
    newEvidenceCount,
    unresolvedChallengeCount: challengeLedger.challenges.filter((challenge) => challenge.status === 'unresolved').length,
    dismissedChallengeCount: challengeLedger.challenges.filter((challenge) => challenge.status === 'dismissed').length,
    upheldChallengeCount: challengeLedger.challenges.filter((challenge) => challenge.status === 'upheld').length,
    followUpSearchCount,
    stopReason,
  };
}

function inferRunMode(config) {
  if (config.useMocks) return 'mock';
  if (config.modelProvider === 'pi') return 'pi_models';
  return 'api';
}

function inferSearchMode(config) {
  if (config.useMocks) return 'mock';
  if (config.searchProvider === 'cli') return 'tavily_cli';
  if (config.searchProvider === 'api') return 'tavily_api';
  return 'mixed';
}
