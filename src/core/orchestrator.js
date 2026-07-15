import { resolve } from 'node:path';
import { buildAuditRecord, hashObject } from '../audit/hash.js';
import { anchorReport } from '../audit/anchorOnChain.js';
import { assessClaimQuality } from '../claims/claimQuality.js';
import { extractClaims } from '../claims/extractClaims.js';
import { buildChallengeLedger } from '../challenge/challengeLedger.js';
import {
  createConvergenceTrace,
  recordConvergenceRound,
  summarizeConvergence,
} from '../convergence/convergenceController.js';
import { assertCompetitionConfig, loadConfig, validateRuntimeConfig } from '../config/env.js';
import { runIndependentVerifiers } from '../consensus/independentVerify.js';
import { buildEvidenceRoom } from '../evidence/evidenceRoom.js';
import { buildAuthoritySearchPlans } from '../evidence/authorityMediaCatalog.js';
import { buildClaimEvidenceViewFromRoom, buildEventEvidenceIndexFromClaimReports } from '../evidence/eventEvidenceIndex.js';
import { createSearchProvider } from '../evidence/searchProvider.js';
import { createModelProvider } from '../gonka/gonkaClient.js';
import { normalizeInput } from '../input/normalizeInput.js';
import { planQueries } from '../query/planQueries.js';
import { writeJsonReport } from '../reports/generateJsonReport.js';
import { writeMarkdownReport } from '../reports/generateMarkdownReport.js';
import { writeHtmlReport } from '../reports/generateHtmlReport.js';
import { buildInferenceReport } from '../reports/inferenceReport.js';
import { buildGlobalEvidenceSummary, scoreClaim, scoreOverall } from '../scoring/truthScore.js';
import { buildSemanticTruthScoreLedger } from '../scoring/semanticTruthScore.js';
import { createReportId } from '../utils/ids.js';
import { buildV3Participants, runV3ChallengeJuryLoop } from '../v3/adversarialProtocol.js';
import { buildV3ParticipantsFromRouting, describeLoadedRouting, loadModelRouting } from '../models/modelRouting.js';
import { assessIndictmentSeverity } from '../v3/severity.js';
import { runFinalAggregationV3 } from '../v3/finalAggregation.js';
import { buildRuntimeBudget } from '../runtime/budget.js';
import { createStageMonitor } from '../runtime/stageMonitor.js';
import { promptRegistrySummary } from '../gonka/prompts.js';
import { verdictFromScore } from './types.js';
import { scoreBandSummary } from '../scoring/scoreSemantics.js';
import { createEventSink } from '../web/eventSink.js';

export async function verify(commandInput, options = {}) {
  const config = loadConfig({
    ...options,
    mock: commandInput.mock ?? options.mock,
    modelRouting: commandInput.modelRouting ?? options.modelRouting,
    modelRoutingPath: commandInput.modelRoutingPath ?? options.modelRoutingPath,
    budgetMode: commandInput.budgetMode ?? options.budgetMode,
    outputLanguage: commandInput.language ?? commandInput.outputLanguage ?? options.outputLanguage,
    stageLogLevel: commandInput.stageLogLevel ?? options.stageLogLevel,
  });
  assertCompetitionConfig(config);
  const runtimeBudget = buildRuntimeBudget(config);
  applyRuntimeBudget(config, runtimeBudget);
  const warnings = validateRuntimeConfig(config);
  const createdAt = new Date().toISOString();
  const id = createReportId(new Date(createdAt));
  const eventSink = createEventSink({ taskId: options.taskId, reportId: id, onEvent: options.onEvent });
  const monitor = createStageMonitor({ budget: runtimeBudget, logLevel: config.stageLogLevel, warnings, eventSink, context: { taskId: options.taskId || id } });
  const traces = [];
  const reportsDir = resolve(options.cwd || process.cwd(), config.reportsDir);

  const input = await monitor.runStage('normalize_input', { inputType: commandInput.url ? 'url' : 'text' }, () => normalizeInput(commandInput, config));
  warnings.push(...input.warnings);

  const modelProvider = instrumentModelProvider(createModelProvider(config, warnings), eventSink, config.outputLanguage, options.signal);
  const searchProvider = createSearchProvider(config, warnings);
  const modelRouting = config.modelProvider === 'routing' ? loadModelRouting(config, warnings) : null;
  const claims = await monitor.runStage('extract_claims', { maxClaims: runtimeBudget.maxClaims, referenceTime: createdAt }, () => extractClaims(input, modelProvider, traces, warnings, { maxClaims: runtimeBudget.maxClaims, referenceTime: createdAt }));
  for (let index = 0; index < claims.length; index += 1) {
    await eventSink.emit({ type: 'claim.extracted', claimId: claims[index].id, payload: { claim: claims[index], index, total: claims.length } });
  }
  const v3Participants = buildV3ParticipantsFromRouting(config, warnings) || buildV3Participants(config, warnings);

  const claimReports = [];
  for (const claim of claims) {
    await eventSink.emit({ type: 'claim.started', claimId: claim.id, payload: { claimId: claim.id } });
    try {
      const claimReport = await monitor.runStage('claim_total', { claimId: claim.id }, async () => {
        const claimQuality = assessClaimQuality(claim);
      const claimForPlanning = { ...claim, ...claimQuality };
      const queryPlan = await monitor.runStage('query_plan', { claimId: claim.id }, () => planQueries(claimForPlanning, input, {
        initialBudget: runtimeBudget.initialQueryBudget,
        followUpBudget: runtimeBudget.followUpBudget,
      }));
      const convergenceTrace = createConvergenceTrace(claim.id);
      const followUpSearchPlans = [];

      const authoritySearchCount = buildAuthoritySearchPlans(claimForPlanning).length;
      let evidenceRoom = await monitor.runStage('evidence_room', { claimId: claim.id, queryCount: queryPlan.queries.length + authoritySearchCount, authoritySearchCount }, () => buildEvidenceRoom(claimForPlanning, input, searchProvider, warnings, queryPlan, {
        modelProvider,
        traces,
        eventSink,
      }));
      const modelConsensus = await monitor.runStage('verifier_and_challenge', { claimId: claim.id, legacyChallengeDisabled: true }, () => runIndependentVerifiers(claimForPlanning, evidenceRoom, modelProvider, traces, warnings));
      const challengeLedger = buildChallengeLedger(claimForPlanning, [], []);
      recordConvergenceRound(convergenceTrace, buildRoundRecord({
        round: 0,
        challengeLedger,
        newEvidenceCount: evidenceRoom.evidences.length,
        stopReason: 'legacy_prechallenge_disabled',
      }));

      let v3Loop;
      try {
        v3Loop = await monitor.runStage('v3_challenge_jury', { claimId: claim.id, participants: v3Participants.length }, () => runV3ChallengeJuryLoop({
          claim: claimForPlanning,
          evidenceRoom,
          modelConsensus,
          existingIndictments: claimReports.flatMap((claimReport) => claimReport.indictmentRoom?.entries || []),
          participants: v3Participants,
          modelProvider,
          searchProvider,
          traces,
          warnings,
          config,
          eventSink,
        }));
        evidenceRoom = v3Loop.evidenceRoom;
      } catch (error) {
        if (config.competitionMode) throw error;
        warnings.push(`V3 challenge/jury loop degraded for ${claim.id}: ${error.message}`);
        v3Loop = buildFallbackV3Loop(claimForPlanning, evidenceRoom, error);
      }

      const score = scoreClaim(claimForPlanning, evidenceRoom, challengeLedger, claimQuality, modelConsensus);
      return {
        claim: { ...claim, ...claimQuality },
        claimQuality,
        queryPlan,
        followUpSearchPlans,
        evidenceRoom,
        evidenceQualityProfile: evidenceRoom.evidenceQualityProfile,
        modelConsensus,
        challengeLedger,
        convergenceTrace,
        indictmentRoom: v3Loop.indictmentRoom,
        convergenceTraceV3: v3Loop.convergenceTraceV3,
        priorSupportScore: score.priorSupportScore,
        priorSupportVerdict: score.priorSupportVerdict,
        priorSupportBand: score.priorSupportBand,
        supportConfidence: score.supportConfidence,
        falseRisk: score.falseRisk,
        scoreBreakdown: score.scoreBreakdown,
        semanticTruthScore: score.semanticTruthScore,
        slotBreakdown: score.slotBreakdown,
        components: score.components,
        riskContributions: score.riskContributions,
        verdictModifiers: score.verdictModifiers,
        whyNotHigher: score.whyNotHigher,
        whyNotLower: score.whyNotLower,
      };
      });
      claimReports.push(claimReport);
      await eventSink.emit({ type: 'claim.completed', claimId: claim.id, payload: { claimId: claim.id, priorSupportScore: claimReport.priorSupportScore, evidenceCount: claimReport.evidenceRoom?.evidences?.length || 0, indictmentCount: claimReport.indictmentRoom?.entries?.length || 0 } });
    } catch (error) {
      await eventSink.emit({ type: 'claim.failed', claimId: claim.id, payload: { claimId: claim.id, error: { message: error.message, code: error.code } } });
      if (config.competitionMode) throw error;
      warnings.push(`Claim ${claim.id} failed: ${error.message}`);
      claimReports.push(buildFailedClaimReport(claim, error));
    }
  }

  let eventEvidenceIndex = buildEventEvidenceIndexFromClaimReports(claimReports);
  for (const claimReport of claimReports) claimReport.claimEvidenceView = buildClaimEvidenceViewFromRoom(claimReport, eventEvidenceIndex);

  const overallV2 = scoreOverall(claimReports);
  const allIndictmentEntries = claimReports.flatMap((claimReport) => claimReport.indictmentRoom?.entries || []);
  await monitor.runStage('severity', { indictmentEntryCount: allIndictmentEntries.length }, () => assessIndictmentSeverity({
    entries: allIndictmentEntries,
    claimReports,
    participants: v3Participants,
    modelProvider,
    traces,
    warnings,
    config,
    eventSink,
  }));
  const finalAggregationRaw = await monitor.runStage('final_aggregation', { claimCount: claimReports.length, indictmentEntryCount: allIndictmentEntries.length }, () => runFinalAggregationV3({
    claimReports,
    indictmentEntries: allIndictmentEntries,
    participants: v3Participants,
    modelProvider,
    traces,
    warnings,
    config,
    eventEvidenceIndex,
    eventSink,
  }));
  eventEvidenceIndex = buildEventEvidenceIndexFromClaimReports(claimReports);
  for (const claimReport of claimReports) claimReport.claimEvidenceView = buildClaimEvidenceViewFromRoom(claimReport, eventEvidenceIndex);
  const eventIndictmentRoom = buildEventIndictmentRoom(claimReports, allIndictmentEntries);
  const degradationStatus = buildDegradationStatus({ config, traces, warnings, claimReports, v3Participants });
  const reliabilityStatus = buildReliabilityStatus({ config, traces, warnings, claimReports, v3Participants, monitorSummary: monitor.summary() });
  const finalAggregation = applyReliabilityGate(finalAggregationRaw, reliabilityStatus);
  await eventSink.emit({ type: 'truth_score.ready', reportId: id, stage: 'final_aggregation', payload: {
    truthScore: finalAggregation.finalTruthScore,
    verdict: finalAggregation.finalVerdict,
    verificationConfidence: finalAggregation.verificationConfidence,
    agreementLevel: finalAggregation.agreementLevel,
    modelVerdicts: finalAggregation.modelVerdicts,
  } });
  const inferenceSteps = buildInferenceSteps(traces);
  const inferenceReport = buildInferenceReport({
    id, createdAt, input, claimReports, eventEvidenceIndex, eventIndictmentRoom,
    finalAggregation, overallPriorSupport: overallV2, inferenceSteps,
  });
  const gonkaNetwork = buildGonkaNetwork(config, traces);
  const gonkaSteps = inferenceSteps.filter((step) => step.provider === 'gonka');
  const compliance = buildCompliance({ config, traces, claimReports, finalAggregation, monitorSummary: monitor.summary() });
  const reportWithoutAudit = {
    schemaVersion: 'v4',
    id,
    createdAt,
    runMode: inferRunMode(config, degradationStatus),
    searchMode: inferSearchMode(config),
    outputLanguage: config.outputLanguage,
    referenceTime: createdAt,
    informationCollectionPolicy: {
      version: 'model_information_screening_v1',
      claimTypes: ['current_news', 'factual'],
      highTrustCandidateLimit: { currentNewsChinese: 10, currentNewsInternational: 10, factual: 10 },
      selectionLimits: { highTrust: 6, initialOpenWeb: 2, followUpPerQuery: 1 },
      followUpSearchResultsPerQuery: 5,
      activeEvidenceRelations: ['supports', 'refutes'],
      highTrustSourceWeight: 1,
    },
    degradationStatus,
    reliabilityStatus,
    gonkaNetwork,
    gonka: {
      router: gonkaNetwork.router,
      modelsUsed: gonkaNetwork.modelsUsed,
      requestIds: gonkaSteps.map((step) => step.requestId).filter(Boolean),
      totalRequests: gonkaSteps.length,
      missingRequestIdCount: gonkaSteps.filter((step) => step.status === 'ok' && !step.requestId).length,
    },
    compliance,
    inferenceSteps,
    input,
    modelRouting: describeLoadedRouting(modelRouting),
    runtime: {
      budget: runtimeBudget,
      stageSummary: monitor.summary(),
    },
    v3Protocol: {
      participants: v3Participants.map(sanitizeParticipantForReport),
      challengeIntensity: runtimeBudget.challengeIntensity,
      selfVetoThreshold: config.v3.selfVetoThreshold,
      juryAdmissionThreshold: config.v3.juryAdmissionThreshold,
      maxChallengeCycles: config.v3.maxChallengeCycles,
      challengeSearchCycles: config.v3.challengeSearchCycles,
      maxSearchCallsPerChallenger: config.v3.maxSearchCallsPerChallenger,
      stopCondition: 'stop_after_full_cycle_without_admission',
    },
    claims: claimReports,
    eventEvidenceIndex,
    eventIndictmentRoom,
    finalAggregation,
    inferenceReport,
    scoreSemantics: finalAggregation.scoreSemantics,
    promptRegistry: promptRegistrySummary(),
    globalEvidenceSummary: eventEvidenceIndex.qualityProfile || buildGlobalEvidenceSummary(claimReports),
    convergenceSummary: summarizeConvergence(claimReports),
    overallPriorSupport: overallV2,
    overallVerdict: finalAggregation.finalVerdict,
    truthScore: finalAggregation.finalTruthScore,
    summary: finalAggregation.summary,
    whyNotHigher: [...overallV2.whyNotHigher, ...buildV3WhyNotHigher(eventIndictmentRoom, finalAggregation), ...(degradationStatus.overallMode === 'gonka_live' ? [] : [config.outputLanguage === 'en' ? 'This verification used degraded model calls or a non-Gonka run mode; the conclusion requires human review.' : '本次核验存在模型调用降级或非 Gonka 运行模式，结论可信度需人工复核。']), ...reliabilityStatus.reasons.map((reason) => config.outputLanguage === 'en' ? `Reliability limitation: ${reason}` : `可靠性限制：${reason}`)],
    whyNotLower: [...overallV2.whyNotLower, ...buildV3WhyNotLower(eventIndictmentRoom, finalAggregation)],
    warnings,
  };

  const audit = buildAuditRecord(reportWithoutAudit, traces);
  await eventSink.emit({ type: 'audit.anchor_started', reportId: id, stage: 'anchor', payload: { reportHash: audit.reportHash } });
  audit.onChainAnchor = await monitor.runStage('anchor', { reportHash: audit.reportHash }, () => anchorReport(audit.reportHash, config));
  await eventSink.emit({ type: 'audit.anchor_completed', reportId: id, stage: 'anchor', payload: { reportHash: audit.reportHash, anchor: audit.onChainAnchor } });

  const report = { ...reportWithoutAudit, audit };
  report.runtime.stageSummary = monitor.summary();

  const { jsonPath, markdownPath, htmlPath } = await monitor.runStage('report_write', { reportsDir }, async () => ({
    jsonPath: await writeJsonReport(report, reportsDir),
    markdownPath: await writeMarkdownReport(report, reportsDir),
    htmlPath: await writeHtmlReport(report, reportsDir),
  }));

  await eventSink.emit({ type: 'report.ready', reportId: id, stage: 'report_write', payload: {
    reportId: id,
    reportHash: audit.reportHash,
    urls: { json: `/reports/${id}`, markdown: `/reports/${id}?format=md`, html: `/reports/${id}?format=html` },
    anchor: audit.onChainAnchor,
  } });
  return { report, paths: { json: jsonPath, markdown: markdownPath, html: htmlPath } };
}


function buildInferenceSteps(traces = []) {
  return traces.map((trace, index) => ({
    stepId: trace.stepId || `step_${String(index + 1).padStart(4, '0')}`,
    parentStepId: trace.parentStepId || null,
    stage: trace.stage || 'model_reasoning',
    stageLabel: inferenceStageLabel(trace.stage),
    claimId: trace.claimId || null,
    role: trace.role,
    provider: trace.provider,
    model: trace.model,
    requestId: trace.requestId || null,
    requestIdSource: trace.requestIdSource || null,
    responseId: trace.responseId || null,
    status: trace.callStatus === 'timeout' ? 'timeout' : trace.callStatus === 'failed' || trace.fallback ? 'failed' : 'ok',
    requestIdUnavailable: Boolean(trace.requestIdUnavailable),
    latencyMs: trace.latencyMs ?? null,
    createdAt: trace.createdAt,
  })).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.stepId.localeCompare(b.stepId));
}

function inferenceStageLabel(stage) {
  return ({ extract_claims: '提取事实声明', information_screening: '信息筛选', follow_up_information_screening: '后续信息筛选', verifier_and_challenge: '独立验证与质疑', rebuttals: '证据辩护', v3_challenge_jury: '质疑与陪审', severity: '严重性评估', final_aggregation: '最终聚合' })[stage] || stage || '模型推理';
}

function buildCompliance({ config, traces, claimReports, finalAggregation, monitorSummary }) {
  const reasons = [];
  const allAiCallsViaGonka = traces.length > 0 && traces.every((trace) => trace.provider === 'gonka' && !trace.fallback);
  const allSuccessfulCallsHaveRequestId = allAiCallsViaGonka && traces.filter((trace) => !trace.fallback && !['failed', 'timeout'].includes(trace.callStatus)).every((trace) => Boolean(trace.requestId));
  const queryLog = claimReports.flatMap((claimReport) => claimReport.evidenceRoom?.queryLog || []);
  const realTimeSearchExecuted = queryLog.length > 0 && queryLog.some((entry) => ['ok', 'empty'].includes(entry.status || 'ok'));
  const claimExtractionSucceeded = !monitorSummary.erroredStages?.includes('extract_claims') && claimReports.length > 0;
  const finalAggregationSucceeded = Boolean(finalAggregation?.finalTruthScore !== undefined) && !monitorSummary.erroredStages?.includes('final_aggregation');
  if (!config.competitionMode) reasons.push('Runtime profile is not competition.');
  if (!allAiCallsViaGonka) reasons.push('Not all AI calls were successful Gonka calls.');
  if (!allSuccessfulCallsHaveRequestId) reasons.push('At least one successful Gonka call has no Request ID.');
  if (!claimExtractionSucceeded) reasons.push('Claim extraction did not complete.');
  if (!realTimeSearchExecuted) reasons.push('Real-time search was not successfully executed.');
  if (!finalAggregationSucceeded) reasons.push('Final aggregation did not complete.');
  const status = config.competitionMode && reasons.length === 0 ? 'compliant' : 'non_compliant';
  return { allAiCallsViaGonka, allSuccessfulCallsHaveRequestId, realTimeSearchExecuted, hasTraceableExplanation: traces.length > 0 && claimReports.length > 0, claimExtractionSucceeded, finalAggregationSucceeded, status, reasons };
}

function instrumentModelProvider(provider, eventSink, outputLanguage = 'zh', signal) {
  if (!eventSink || !provider?.completeJson) return provider;
  return new Proxy(provider, {
    get(target, property, receiver) {
      if (property !== 'completeJson') return Reflect.get(target, property, receiver);
      return async (request) => {
        const startedAt = Date.now();
        const stepId = request.stepId || `step_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        const model = { label: request.role, modelId: request.model, role: request.role };
        await eventSink.emit({ type: 'model.call_started', stage: request.stage, claimId: request.claimId, model, payload: { stepId, stage: request.stage, claimId: request.claimId || null, role: request.role, provider: 'gonka', modelId: request.model, status: 'started' } });
        try {
          const localizedRequest = {
            ...request,
            stepId,
            signal,
            messages: (request.messages || []).map((message, index) => index === 0 && message.role === 'system'
              ? { ...message, content: `${message.content}\n\n${languageInstruction(outputLanguage, request.role)}` }
              : message),
          };
          const result = await target.completeJson(localizedRequest);
          const providerTraces = result?.traces?.length ? result.traces : [result?.trace].filter(Boolean);
          for (let traceIndex = 0; traceIndex < providerTraces.length; traceIndex += 1) {
            const trace = providerTraces[traceIndex];
            trace.stepId ||= traceIndex === 0 ? stepId : `${stepId}_child_${traceIndex}`;
            trace.stage ||= request.stage || 'model_reasoning';
            trace.claimId ??= request.claimId || null;
            trace.role ||= request.role;
            trace.model ||= request.model;
            trace.createdAt ||= new Date(startedAt).toISOString();
            await eventSink.emit({
              type: trace.callStatus === 'failed' || trace.callStatus === 'timeout' ? 'model.call_failed' : 'model.call_completed',
              stage: trace.stage || request.stage, claimId: trace.claimId || request.claimId,
              model: { ...model, label: trace.role || model.label, modelId: trace.model || request.model, providerId: trace.provider },
              payload: {
                stepId: trace.stepId, parentStepId: trace.parentStepId || null, stage: trace.stage || request.stage,
                claimId: trace.claimId || request.claimId || null, role: trace.role || request.role, provider: trace.provider,
                model: trace.model || request.model, requestId: trace.requestId, requestIdSource: trace.requestIdSource,
                responseId: trace.responseId, shardId: trace.shardId, status: trace.callStatus || 'ok',
                requestIdUnavailable: Boolean(trace.requestIdUnavailable), durationMs: trace.latencyMs ?? Date.now() - startedAt,
                fallback: Boolean(trace.fallback), fallbackReason: trace.fallbackReason, repaired: Boolean(trace.repaired), callStatus: trace.callStatus || 'ok',
                createdAt: trace.createdAt,
              },
            });
          }
          return result;
        } catch (error) {
          await eventSink.emit({ type: 'model.call_failed', stage: request.stage, claimId: request.claimId, model, payload: { stepId, stage: request.stage, claimId: request.claimId || null, role: request.role, provider: 'gonka', status: error.name === 'AbortError' ? 'timeout' : 'failed', durationMs: Date.now() - startedAt, error: { message: error.message, code: error.code } } });
          throw error;
        }
      };
    },
  });
}

function languageInstruction(language, role) {
  if (role === 'claim_extractor') {
    return 'Claim extraction is bilingual: textZh must be concise Simplified Chinese and textEn must be concise English. Preserve identical entities, numbers, dates, locations, negations, and causal meaning in both fields. The text field must preserve the input language.';
  }
  return language === 'en'
    ? 'Output language: English. All human-readable JSON string values, including claims, reasons, challenges, jury opinions, summaries, and search queries, must be concise English.'
    : '输出语言：简体中文。所有供人阅读的 JSON 字符串值，包括 Claim、理由、质疑、陪审意见、总结和检索词，都必须使用简洁的简体中文。';
}

function applyRuntimeBudget(config, runtimeBudget) {
  config.budgetMode = runtimeBudget.mode;
  config.runtimeBudget = runtimeBudget;
  config.v3 = {
    ...config.v3,
    challengeIntensity: runtimeBudget.challengeIntensity,
    maxChallengeCycles: runtimeBudget.v3MaxChallengeCycles,
    requiredSaturationCycles: runtimeBudget.v3RequiredSaturationCycles,
    challengeSearchCycles: runtimeBudget.v3ChallengeSearchCycles,
    maxSearchCallsPerChallenger: runtimeBudget.v3MaxSearchCallsPerMetaVerdict,
    maxSearchCallsPerMetaVerdict: runtimeBudget.v3MaxSearchCallsPerMetaVerdict,
  };
}

function buildFailedClaimReport(claim, error) {
  const claimQuality = assessClaimQuality(claim);
  const evidenceQualityProfile = emptyEvidenceQualityProfile();
  const evidenceRoom = {
    id: `room_${claim.id}`,
    claimId: claim.id,
    admissionPolicy: 'model_information_screening_v1',
    queryLog: [],
    screeningLog: [],
    rejectedEvidenceCount: 0,
    lowRelevanceEvidenceCount: 0,
    rejectedEvidence: [],
    quarantinedEvidence: [],
    supportingEvidence: [],
    refutingEvidence: [],
    contextEvidence: [],
    strongSupportObligations: [],
    evidences: [],
    evidenceQualityProfile,
  };
  evidenceRoom.roomHash = hashObject(evidenceRoom);
  const challengeLedger = { claimId: claim.id, challenges: [], rebuttals: [], suspiciousPoints: [], ledgerHash: hashObject({ claimId: claim.id, failed: true }) };
  const modelConsensus = { claimId: claim.id, verifierResults: [], agreementLevel: 'low', consensusScore: 50, consensusNote: `Claim stage failed: ${error.message}` };
  const semanticTruthScore = buildSemanticTruthScoreLedger({
    claim: { ...claim, ...claimQuality },
    evidenceRoom,
    challengeLedger,
    claimQuality,
    modelConsensus,
    fallbackScore: 45,
  });
  const priorSupportScore = semanticTruthScore.claimScore;
  const priorSupportBand = scoreBandSummary(priorSupportScore);
  const convergenceTraceV3 = { claimId: claim.id, rounds: [], degraded: true, error: error.message };
  const indictmentRoom = { id: `indictment_${claim.id}`, claimId: claim.id, entries: [], rejections: [], metaVerdicts: [], convergenceTraceV3 };
  indictmentRoom.roomHash = hashObject(indictmentRoom);
  return {
    claim: { ...claim, ...claimQuality },
    claimQuality,
    queryPlan: { claimId: claim.id, queries: [], rationale: `Claim stage failed: ${error.message}`, budget: { initial: 0, followUp: 0 } },
    followUpSearchPlans: [],
    evidenceRoom,
    evidenceQualityProfile,
    modelConsensus,
    challengeLedger,
    convergenceTrace: { claimId: claim.id, rounds: [{ round: 0, stopReason: 'claim_stage_failed', newEvidenceCount: 0, unresolvedChallengeCount: 0, dismissedChallengeCount: 0, upheldChallengeCount: 0, followUpSearchCount: 0 }] },
    indictmentRoom,
    convergenceTraceV3,
    priorSupportScore,
    priorSupportVerdict: semanticTruthScore.verdict,
    priorSupportBand,
    supportConfidence: 0,
    falseRisk: 0.5,
    semanticTruthScore,
    slotBreakdown: semanticTruthScore.slots,
    scoreBreakdown: { scoreType: 'semantic_fact_accuracy_ledger', priorSupportScore, priorSupportVerdict: semanticTruthScore.verdict, priorSupportBand, semanticTruthScore, slotBreakdown: semanticTruthScore.slots, whyNotHigher: [`Claim stage failed: ${error.message}`], whyNotLower: ['The system preserved this claim instead of dropping it from the report.'] },
    components: {},
    riskContributions: [{ type: 'claim_stage_failed', description: error.message, impact: 0.2 }],
    verdictModifiers: ['claim_stage_failed', 'evidence_insufficient'],
    whyNotHigher: [`Claim stage failed: ${error.message}`],
    whyNotLower: ['The claim is retained for transparent uncertainty rather than silently omitted.'],
  };
}

function emptyEvidenceQualityProfile() {
  return {
    evidenceCount: 0,
    supportCount: 0,
    refuteCount: 0,
    contextCount: 0,
    unknownCount: 0,
    primarySourceCount: 0,
    independentDomainCount: 0,
    duplicateCount: 0,
    lowRelevanceCount: 0,
    averageQualityScore: 0,
    averageRelevanceScore: 0,
    conflictLevel: 0,
    freshnessSummary: 'no_evidence',
    sourceTypeDistribution: {},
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

function buildDegradationStatus({ config, traces, warnings, claimReports = [], v3Participants = [] }) {
  const degradedCalls = traces
    .filter((trace) => trace.fallback || trace.provider !== 'gonka' || trace.requestIdUnavailable)
    .map((trace) => ({
      role: trace.role,
      model: trace.model,
      reason: trace.fallbackReason || (trace.provider !== 'gonka' ? `provider=${trace.provider || 'unknown'}` : 'requestIdUnavailable'),
      fallbackUsed: trace.fallback ? 'mock_role_fallback' : (trace.provider || 'unknown'),
    }));
  const jsonRepairCount = traces.filter((trace) => trace.repaired).length;
  let overallMode = 'gonka_live';
  if (config.useMocks) overallMode = 'mock';
  else if (config.modelProvider === 'routing') overallMode = 'model_routing_debug';
  else if (config.modelProvider === 'pi') overallMode = 'pi_dev_fallback';
  else if (degradedCalls.length > 0 || v3Participants.some((participant) => participant.realIdentity === false) || warnings.some((warning) => /falling back|incomplete|failed/i.test(warning))) overallMode = 'gonka_partial';
  const v3ProtocolDegradations = [];
  if (v3Participants.some((participant) => participant.realIdentity === false)) v3ProtocolDegradations.push('simulated_third_identity');
  if (claimReports.some((claimReport) => claimReport.convergenceTraceV3?.stoppedByHardCap)) v3ProtocolDegradations.push('challenge_loop_hard_cap');
  return { overallMode, degradedCalls, jsonRepairCount, v3ProtocolDegradations };
}

function buildReliabilityStatus({ config, traces, warnings, claimReports = [], v3Participants = [], monitorSummary = {} }) {
  const queryEntries = claimReports.flatMap((claimReport) => claimReport.evidenceRoom?.queryLog || []);
  const failedQueries = queryEntries.filter((entry) => entry.status === 'failed').length;
  const emptyQueries = queryEntries.filter((entry) => entry.status === 'empty').length;
  const okQueries = queryEntries.filter((entry) => !entry.status || entry.status === 'ok').length;
  const criticalClaimSearchFailed = claimReports.some((claimReport) => {
    const entries = claimReport.evidenceRoom?.queryLog || [];
    return entries.length > 0 && entries.every((entry) => entry.status === 'failed');
  });
  const fallbackCalls = traces.filter((trace) => trace.fallback).length;
  const timeoutCalls = traces.filter((trace) => trace.callStatus === 'timeout' || trace.errorType === 'timeout').length;
  const failedCalls = traces.filter((trace) => trace.callStatus === 'failed').length;
  const requestIdMissingCalls = traces.filter((trace) => trace.requestIdUnavailable).length;
  const nonGonkaCalls = traces.filter((trace) => trace.provider && trace.provider !== 'gonka').length;
  const reasons = [];

  let level = 'full';
  let scoreCap = 100;
  let scoreFloor = 0;
  let confidenceCap = 1;
  let verdictReliability = 'high';

  const limit = (nextLevel, nextScoreCap, nextConfidenceCap, reason, nextScoreFloor = 0) => {
    const order = { full: 0, limited: 1, degraded: 2, unreliable: 3 };
    if (order[nextLevel] > order[level]) level = nextLevel;
    scoreCap = Math.min(scoreCap, nextScoreCap);
    scoreFloor = Math.max(scoreFloor, nextScoreFloor);
    confidenceCap = Math.min(confidenceCap, nextConfidenceCap);
    if (reason && !reasons.includes(reason)) reasons.push(reason);
  };

  if (config.useMocks) limit('unreliable', 55, 0.45, 'mock 模式只能证明流程，不能作为真实核验结论。', 45);
  if (config.modelProvider === 'pi') limit('degraded', 70, 0.65, '使用 Pi 本地模型代理，非正式 Gonka live 路由。', 30);
  if (config.modelProvider === 'routing') limit('limited', 95, 0.9, '使用本地 model-routing debug，结论按真实模型基线解读，非 Gonka 合规证明。', 0);
  if (v3Participants.some((participant) => participant.realIdentity === false)) limit('limited', 95, 0.9, '第三席位复用已有模型并采用独立 clean prompt，不等同于第三个独立模型身份。', 0);
  if (fallbackCalls > 0) limit('degraded', 70, 0.65, `${fallbackCalls} 次模型调用进入 fallback。`, 30);
  if (timeoutCalls > 0 || failedCalls > 0) limit('degraded', 70, 0.65, `${timeoutCalls + failedCalls} 次模型调用失败或超时。`, 30);
  if (requestIdMissingCalls > 0) limit('limited', 85, 0.85, `${requestIdMissingCalls} 次模型调用缺少可审计 request id。`, 15);
  if (nonGonkaCalls > 0 && !config.useMocks && config.modelProvider !== 'routing') limit('limited', 85, 0.85, `${nonGonkaCalls} 次模型调用不是 gonka provider。`, 15);
  if (failedQueries > 0) limit('degraded', 75, 0.7, `${failedQueries} 次检索失败，不能等同于“无证据”。`, 25);
  if (criticalClaimSearchFailed) limit('degraded', 70, 0.65, '至少一个关键 claim 的全部检索失败；该 claim 按证据不足降级，但不覆盖其他明确 claim。', 25);
  if ((monitorSummary.timedOutStages || []).length > 0) limit('degraded', 70, 0.65, '运行阶段出现超时，流程完整性受限。', 30);
  if (warnings.some((warning) => /falling back|fallback|failed|timeout/i.test(warning))) limit(level === 'full' ? 'limited' : level, scoreCap, confidenceCap, 'warnings 中存在失败、超时或 fallback 信号。');

  if (level === 'limited') verdictReliability = 'medium';
  if (level === 'degraded') verdictReliability = 'low';
  if (level === 'unreliable') verdictReliability = 'unreliable';

  return {
    level,
    confidenceCap,
    scoreCap,
    scoreFloor,
    verdictReliability,
    reasons,
    model: {
      totalCalls: traces.length,
      failedCalls,
      timeoutCalls,
      fallbackCalls,
      requestIdMissingCalls,
      nonGonkaCalls,
    },
    retrieval: {
      totalQueries: queryEntries.length,
      okQueries,
      emptyQueries,
      failedQueries,
      criticalClaimSearchFailed,
    },
    policyFlags: [
      ...(config.useMocks ? ['mock_mode'] : []),
      ...(config.modelProvider === 'pi' ? ['pi_dev_fallback'] : []),
      ...(config.modelProvider === 'routing' ? ['routing_debug'] : []),
      ...(v3Participants.some((participant) => participant.realIdentity === false) ? ['simulated_model_identity'] : []),
    ],
  };
}

function applyReliabilityGate(finalAggregation, reliabilityStatus) {
  const rawTruthScore = finalAggregation.finalTruthScore ?? 50;
  const publicTruthScore = rawTruthScore;
  const rawConfidence = finalAggregation.truthScoreCalculation?.verificationConfidence ?? 1;
  const verificationConfidence = Math.min(rawConfidence, reliabilityStatus.confidenceCap ?? 1);
  return {
    ...finalAggregation,
    rawTruthScore,
    reliabilityApplied: verificationConfidence !== rawConfidence,
    reliabilityCap: reliabilityStatus.scoreCap,
    reliabilityFloor: reliabilityStatus.scoreFloor,
    verdictReliability: reliabilityStatus.verdictReliability,
    verificationConfidence,
    finalTruthScore: publicTruthScore,
    finalTruthBand: scoreBandSummary(publicTruthScore),
    finalVerdict: verdictFromScore(publicTruthScore),
    summary: verificationConfidence === rawConfidence
      ? finalAggregation.summary
      : `${finalAggregation.summary} Reliability Gate lowered verification confidence from ${rawConfidence} to ${verificationConfidence} (${reliabilityStatus.level}) without altering semantic Truth Score.`,
  };
}

function buildFallbackV3Loop(claim, evidenceRoom, error) {
  const convergenceTraceV3 = {
    claimId: claim.id,
    rounds: [],
    saturationReached: false,
    stoppedByHardCap: false,
    degraded: true,
    error: error.message,
    requiredSaturationCycles: 0,
  };
  const indictmentRoom = {
    id: `indictment_${claim.id}`,
    claimId: claim.id,
    entries: [],
    rejections: [],
    metaVerdicts: [],
    convergenceTraceV3,
  };
  indictmentRoom.roomHash = hashObject(indictmentRoom);
  return { evidenceRoom, indictmentRoom, convergenceTraceV3 };
}

function buildGonkaNetwork(config, traces) {
  const networkTraces = traces.filter((trace) => trace.provider === 'gonka' || String(trace.provider || '').startsWith('routing:'));
  return {
    router: config.modelProvider === 'routing' ? 'model-routing.json -> local SQLite secret DB' : config.gonka.baseUrl,
    modelsUsed: [...new Set(networkTraces.map((trace) => trace.model).filter(Boolean))],
    shardsHit: [...new Set(networkTraces.map((trace) => trace.shardId).filter(Boolean))],
    totalRequests: networkTraces.length,
    totalTokens: networkTraces.reduce((sum, trace) => sum + Number(trace.usage?.totalTokens || 0), 0),
  };
}

function inferRunMode(config, degradationStatus) {
  if (config.useMocks) return 'mock';
  if (config.modelProvider === 'pi') return 'pi_models';
  if (config.modelProvider === 'routing') return 'model_routing_debug';
  return degradationStatus.overallMode === 'gonka_live' ? 'gonka_live' : 'gonka_partial';
}

function inferSearchMode(config) {
  if (config.useMocks) return 'mock';
  if (config.searchProvider === 'cli') return 'tavily_cli';
  if (config.searchProvider === 'api') return 'tavily_api';
  return 'mixed';
}



function sanitizeParticipantForReport(participant) {
  return {
    label: participant.label,
    model: participant.model,
    providerId: participant.providerId,
    modelId: participant.modelId,
    routeLabel: participant.routeLabel,
    realIdentity: participant.realIdentity !== false,
    independence: participant.independence || 'unique_model',
    simulationNote: participant.simulationNote,
  };
}

function buildEventIndictmentRoom(claimReports, allIndictmentEntries) {
  const rejections = claimReports.flatMap((claimReport) => claimReport.indictmentRoom?.rejections || []);
  const metaVerdicts = claimReports.flatMap((claimReport) => claimReport.indictmentRoom?.metaVerdicts || []);
  const convergence = claimReports.map((claimReport) => claimReport.convergenceTraceV3).filter(Boolean);
  const room = {
    id: 'event_indictment_room',
    entries: allIndictmentEntries,
    rejections,
    metaVerdicts,
    convergence,
  };
  return { ...room, roomHash: hashObject(room) };
}

function buildV3WhyNotHigher(eventIndictmentRoom, finalAggregation) {
  const reasons = [];
  const highSeverity = (eventIndictmentRoom.entries || []).filter((entry) => (entry.severity?.avgScore || 0) >= 70).length;
  if ((eventIndictmentRoom.entries || []).length > 0) reasons.push('V3 罪证室存在经双人陪审准入的质疑条目。');
  if (highSeverity > 0) reasons.push(`${highSeverity} 条罪证被评为高严重性，对最终 Truth Score 有显著杀伤力。`);
  if (finalAggregation.agreementLevel === 'disputed') reasons.push('终审模型对最终分数存在显著分歧，报告保留原始意见而不强行抹平。');
  return reasons;
}

function buildV3WhyNotLower(eventIndictmentRoom, finalAggregation) {
  const reasons = [];
  if ((eventIndictmentRoom.rejections || []).length > 0) reasons.push('V3 留痕显示部分候选质疑被自查、陪审或去重驳回，并非所有攻击都进入罪证室。');
  if (['high', 'medium'].includes(finalAggregation.agreementLevel)) reasons.push('终审模型最终分数未出现方向性强冲突。');
  return reasons;
}
