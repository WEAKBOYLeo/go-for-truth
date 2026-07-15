import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function generateHtmlReport(report) {
  const claims = report.claims || [];
  const traces = report.audit?.modelTraces || [];
  return `<!doctype html>
<html lang="${report.outputLanguage === 'en' ? 'en' : 'zh-CN'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Gonka Truth Agent · ${escapeHtml(report.id)}</title>
  <style>
    :root { color-scheme: dark; --bg: #08111f; --panel: #101c2e; --panel2: #14243a; --text: #edf6ff; --muted: #9db3ce; --accent: #64f4c6; --warn: #ffd166; --bad: #ff6b6b; --line: rgba(255,255,255,.12); }
    * { box-sizing: border-box; }
    body { margin: 0; background: radial-gradient(circle at top left, #17345c, var(--bg) 42rem); color: var(--text); font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; line-height: 1.5; }
    main { width: min(1120px, calc(100% - 32px)); margin: 0 auto; padding: 32px 0 56px; }
    header, section, details { border: 1px solid var(--line); background: rgba(16,28,46,.88); border-radius: 18px; box-shadow: 0 20px 70px rgba(0,0,0,.25); }
    header { padding: 28px; margin-bottom: 18px; }
    section, details { padding: 20px; margin: 16px 0; }
    h1, h2, h3 { margin: 0 0 12px; line-height: 1.15; }
    h1 { font-size: clamp(28px, 5vw, 48px); }
    h2 { color: var(--accent); }
    h3 { color: #cfe7ff; }
    p { margin: 8px 0; }
    a { color: var(--accent); }
    code { color: #b9ffdf; background: rgba(100,244,198,.1); padding: 2px 6px; border-radius: 6px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
    .card { background: var(--panel2); border: 1px solid var(--line); border-radius: 14px; padding: 14px; }
    .label { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .08em; }
    .value { font-size: 22px; font-weight: 750; margin-top: 4px; }
    .badge { display: inline-flex; gap: 6px; align-items: center; border: 1px solid var(--line); border-radius: 999px; padding: 5px 10px; margin: 3px 6px 3px 0; background: rgba(255,255,255,.06); color: var(--text); }
    .badge.warn { color: var(--warn); border-color: rgba(255,209,102,.35); }
    .badge.bad { color: var(--bad); border-color: rgba(255,107,107,.35); }
    .muted { color: var(--muted); }
    .score { font-size: 64px; font-weight: 850; color: var(--accent); }
    .evidence { padding: 12px 0; border-top: 1px solid var(--line); }
    .evidence:first-child { border-top: 0; }
    summary { cursor: pointer; font-size: 20px; font-weight: 760; color: var(--accent); }
    ul { padding-left: 20px; }
    table { width: 100%; border-collapse: collapse; overflow: hidden; border-radius: 12px; }
    th, td { padding: 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
    th { color: var(--muted); font-weight: 600; }
    .json { white-space: pre-wrap; overflow-x: auto; max-height: 520px; }
  </style>
</head>
<body>
  <main>
    <header>
      <p class="badge ${report.degradationStatus?.overallMode === 'gonka_live' ? '' : 'warn'}">${escapeHtml(report.degradationStatus?.overallMode || report.runMode || 'unknown')}</p>
      <h1>Gonka Truth Agent V4 Verification Report</h1>
      <p class="muted">Report <code>${escapeHtml(report.id)}</code> · ${escapeHtml(report.createdAt)}</p>
      <div class="grid">
        <div class="card"><div class="label">Truth Score</div><div class="score">${escapeHtml(report.truthScore)}</div></div>
        <div class="card"><div class="label">Verdict</div><div class="value">${escapeHtml(report.overallVerdict)}</div></div>
        <div class="card"><div class="label">Schema</div><div class="value">${escapeHtml(report.schemaVersion)}</div></div>
        <div class="card"><div class="label">Claims</div><div class="value">${claims.length}</div></div>
      </div>
      <p>${escapeHtml(report.summary || '')}</p>
    </header>

    ${renderCompliance(report.compliance)}
    ${renderInferenceSteps(report.inferenceSteps || [])}

    <section>
      <h2>Gonka Network</h2>
      <div class="grid">
        <div class="card"><div class="label">Router</div><div>${escapeHtml(report.gonkaNetwork?.router || 'n/a')}</div></div>
        <div class="card"><div class="label">Requests</div><div class="value">${escapeHtml(report.gonkaNetwork?.totalRequests ?? 0)}</div></div>
        <div class="card"><div class="label">Tokens</div><div class="value">${escapeHtml(report.gonkaNetwork?.totalTokens ?? 0)}</div></div>
        <div class="card"><div class="label">Shards</div><div>${badges(report.gonkaNetwork?.shardsHit || [], 'n/a')}</div></div>
      </div>
      <p class="muted">Models: ${(report.gonkaNetwork?.modelsUsed || []).map((model) => `<code>${escapeHtml(model)}</code>`).join(' ') || 'none'}</p>
    </section>

    <section>
      <h2>Input</h2>
      <p><strong>${escapeHtml(report.input?.inputType || 'text')}:</strong> ${escapeHtml(report.input?.rawInput || '')}</p>
    </section>

    ${renderRuntime(report.runtime)}
    ${renderInferenceReport(report.inferenceReport)}
    ${renderV3Protocol(report)}
    ${renderFinalAggregation(report.finalAggregation)}
    ${renderEventIndictments(report.eventIndictmentRoom)}

    ${claims.map(renderClaim).join('\n')}

    <section>
      <h2>Audit</h2>
      <p>Report Hash: <code>${escapeHtml(report.audit?.reportHash || '')}</code></p>
      ${renderAnchor(report.audit?.onChainAnchor)}
      <h3>Model Request IDs</h3>
      ${renderTraces(traces)}
    </section>

    <details>
      <summary>Raw JSON</summary>
      <pre class="json">${escapeHtml(JSON.stringify(report, null, 2))}</pre>
    </details>
  </main>
</body>
</html>`;
}

export async function writeHtmlReport(report, reportsDir) {
  await mkdir(reportsDir, { recursive: true });
  const path = join(reportsDir, `${report.id}.html`);
  await writeFile(path, generateHtmlReport(report), 'utf8');
  return path;
}



function renderCompliance(compliance) {
  if (!compliance) return '';
  return `<section><h2>Competition Compliance</h2><p><span class="badge ${compliance.status === 'compliant' ? '' : 'warn'}">${escapeHtml(compliance.status)}</span></p><ul><li>All AI calls via Gonka: ${escapeHtml(compliance.allAiCallsViaGonka)}</li><li>All successful calls have Request ID: ${escapeHtml(compliance.allSuccessfulCallsHaveRequestId)}</li><li>Real-time search executed: ${escapeHtml(compliance.realTimeSearchExecuted)}</li>${(compliance.reasons || []).map((reason) => `<li>${escapeHtml(reason)}</li>`).join('')}</ul></section>`;
}

function renderInferenceSteps(steps) {
  if (!steps.length) return '';
  return `<section><h2>Gonka Inference Steps</h2><table><thead><tr><th>Step</th><th>Stage / Role</th><th>Model</th><th>Status</th><th>Request ID</th><th>Latency</th></tr></thead><tbody>${steps.map((step) => `<tr><td>${escapeHtml(step.stepId)}</td><td>${escapeHtml(step.stageLabel || step.stage)}<br><span class="muted">${escapeHtml(step.role)}${step.claimId ? ` · ${escapeHtml(step.claimId)}` : ''}</span></td><td>${escapeHtml(step.model)}</td><td>${escapeHtml(step.status)}</td><td><code>${escapeHtml(step.requestId || 'unavailable')}</code></td><td>${escapeHtml(step.latencyMs ?? 'n/a')}ms</td></tr>`).join('')}</tbody></table></section>`;
}

function renderInferenceReport(inferenceReport) {
  if (!inferenceReport) return '';
  const calc = inferenceReport.truthScoreCalculation || {};
  return `<section><h2>Inference Report</h2>
    <div class="grid">
      <div class="card"><div class="label">Time ID</div><div>${escapeHtml(inferenceReport.timeId || 'n/a')}</div></div>
      <div class="card"><div class="label">Total Rounds</div><div class="value">${escapeHtml(inferenceReport.reasoningRounds?.total ?? 0)}</div></div>
      <div class="card"><div class="label">Evidence Items</div><div class="value">${escapeHtml(inferenceReport.evidenceRoom?.length ?? 0)}</div></div>
      <div class="card"><div class="label">Challenges</div><div class="value">${escapeHtml(inferenceReport.challenges?.length ?? 0)}</div></div>
    </div>
    <p><strong>Object Text:</strong> ${escapeHtml(inferenceReport.subjectText || '')}</p>
    <h3>Evidence Room</h3>
    ${renderInferenceEvidence(inferenceReport.evidenceRoom || [])}
    <h3>Challenge / Severity List</h3>
    ${renderInferenceChallenges(inferenceReport.challenges || [])}
    <h3>TruthScore Calculation</h3>
    <ul>
      <li>Formula: ${escapeHtml(calc.formula || 'n/a')}</li>
      <li>Prior Support: ${escapeHtml(calc.priorSupportScore ?? 'n/a')}</li>
      <li>Model Median: ${escapeHtml(calc.modelMedianScore ?? 'n/a')}</li>
      <li>Risk / Disagreement / Evidence Penalty: ${escapeHtml(calc.riskPenalty ?? 'n/a')} / ${escapeHtml(calc.disagreementPenalty ?? 'n/a')} / ${escapeHtml(calc.evidencePenalty ?? 'n/a')}</li>
      <li>Deterministic / Raw / Final: ${escapeHtml(calc.deterministicScore ?? 'n/a')} / ${escapeHtml(calc.rawTruthScore ?? 'n/a')} / ${escapeHtml(calc.finalTruthScore ?? 'n/a')}</li>
      <li>Final Verdict: ${escapeHtml(calc.finalVerdict || 'n/a')}</li>
      <li>Verification Confidence: ${escapeHtml(calc.verificationConfidence ?? 'n/a')}</li>
    </ul>
    ${renderSlotTable('Correct Slots', calc.topCorrectSlots || [])}
    ${renderSlotTable('Incorrect Slots', calc.topIncorrectSlots || [])}
    ${renderSlotTable('Incomplete Slots', calc.topIncompleteSlots || [])}
    ${renderSlotTable('Unverified Slots', calc.topUnverifiedSlots || [])}
  </section>`;
}

function renderSemanticLedger(semanticTruthScore) {
  if (!semanticTruthScore) return '';
  return `<h3>Semantic Fact Accuracy Ledger</h3>
    <p><span class="badge">${escapeHtml(semanticTruthScore.version)}</span><span class="badge">score ${escapeHtml(semanticTruthScore.claimScore)}</span><span class="badge">${escapeHtml(semanticTruthScore.verdict)}</span><span class="badge">confidence ${escapeHtml(semanticTruthScore.verificationConfidence)}</span><span class="badge">ledger ${escapeHtml(semanticTruthScore.ledgerStatus)}</span><span class="badge">canonical ${escapeHtml(semanticTruthScore.canonicalSource)}</span></p>
    ${semanticTruthScore.canonicalFact ? `<p><strong>Canonical Fact:</strong> <code>${escapeHtml(JSON.stringify(semanticTruthScore.canonicalFact))}</code></p>` : ''}
    ${semanticTruthScore.uncertaintyReasons?.length ? `<p><strong>Uncertainty:</strong> ${escapeHtml(semanticTruthScore.uncertaintyReasons.join(', '))}</p>` : ''}
    ${semanticTruthScore.capsApplied?.length ? `<p>${semanticTruthScore.capsApplied.map((cap) => `<span class="badge bad">${escapeHtml(cap.slotType)} ${escapeHtml(cap.relation)} cap ${escapeHtml(cap.cap)}</span>`).join('')}</p>` : ''}
    ${renderRawSlotTable('Claimed Slots', semanticTruthScore.claimedSlots || [], 'claimedValue')}
    ${renderRawSlotTable('Canonical Slots', semanticTruthScore.canonicalSlots || [], 'canonicalValue')}
    ${renderSlotTable('Aligned Correct Slots', semanticTruthScore.topCorrectSlots || [])}
    ${renderSlotTable('Incorrect Slots', semanticTruthScore.topIncorrectSlots || [])}
    ${renderSlotTable('Incomplete Slots', semanticTruthScore.topIncompleteSlots || [])}
    ${renderSlotTable('Unverified Slots', semanticTruthScore.topUnverifiedSlots || [])}`;
}

function renderRawSlotTable(title, slots, valueKey) {
  if (!slots.length) return `<h4>${escapeHtml(title)}</h4><p class="muted">none</p>`;
  return `<h4>${escapeHtml(title)}</h4><table><thead><tr><th>Slot</th><th>Value</th><th>Rationale</th></tr></thead><tbody>${slots.map((slot) => `<tr><td>${escapeHtml(slot.slotType)}</td><td>${escapeHtml(JSON.stringify(slot[valueKey]))}</td><td>${escapeHtml(slot.rationale || '')}</td></tr>`).join('')}</tbody></table>`;
}

function renderSlotTable(title, slots) {
  if (!slots.length) return `<h4>${escapeHtml(title)}</h4><p class="muted">none</p>`;
  return `<h4>${escapeHtml(title)}</h4><table><thead><tr><th>Slot</th><th>Relation</th><th>Score</th><th>Claimed → Canonical</th><th>Rationale</th></tr></thead><tbody>${slots.map((slot) => `<tr><td>${escapeHtml(slot.slotType)}</td><td>${escapeHtml(slot.relation)}</td><td>${escapeHtml(slot.matchScore)} × ${escapeHtml(slot.weight)} = ${escapeHtml(slot.weightedContribution)}</td><td>${escapeHtml(JSON.stringify(slot.claimedValue))}<br><span class="muted">→ ${escapeHtml(JSON.stringify(slot.canonicalValue))}</span></td><td>${escapeHtml(slot.rationale)}</td></tr>`).join('')}</tbody></table>`;
}

function renderInferenceEvidence(evidences) {
  if (!evidences.length) return '<p class="muted">No evidence recorded.</p>';
  return `<table><thead><tr><th>ID</th><th>Source</th><th>Quality</th><th>Excerpt</th></tr></thead><tbody>${evidences.map((evidence) => `<tr><td>${escapeHtml(evidence.id)}</td><td><a href="${safeUrlAttribute(evidence.url)}">${escapeHtml(evidence.title || evidence.url || '')}</a><br><span class="muted">${escapeHtml(evidence.domain || '')} · ${escapeHtml(evidence.sourceType || '')}</span></td><td>q=${escapeHtml(evidence.qualityScore ?? 'n/a')}<br>rel=${escapeHtml(evidence.relevanceScore ?? 'n/a')}</td><td>${escapeHtml(String(evidence.excerpt || '').slice(0, 260))}</td></tr>`).join('')}</tbody></table>`;
}

function renderInferenceChallenges(challenges) {
  if (!challenges.length) return '<p class="muted">No challenge recorded.</p>';
  return `<table><thead><tr><th>Status</th><th>Challenge</th><th>Scores</th></tr></thead><tbody>${challenges.map((challenge) => `<tr><td>${escapeHtml(challenge.status || challenge.source || 'n/a')}</td><td>${escapeHtml(challenge.challengeText || '')}</td><td>challenge=${escapeHtml(challenge.challengeScore ?? 'n/a')}<br>validity=${escapeHtml(challenge.challengeValidityScore ?? 'n/a')}<br>severity=${escapeHtml(challenge.challengeSeverityScore ?? 'n/a')}<br>risk=${escapeHtml(challenge.riskImpactScore ?? 'n/a')}</td></tr>`).join('')}</tbody></table>`;
}

function renderRuntime(runtime) {
  if (!runtime) return '';
  const budget = runtime.budget || {};
  const summary = runtime.stageSummary || {};
  return `<section><h2>Runtime Budget & Stage Timeline</h2>
    <div class="grid">
      <div class="card"><div class="label">Challenge intensity</div><div class="value">${escapeHtml(budget.challengeIntensity || budget.mode || summary.budgetMode || 'unknown')}</div></div>
      <div class="card"><div class="label">Max claims</div><div class="value">${escapeHtml(budget.maxClaims ?? 'n/a')}</div></div>
      <div class="card"><div class="label">Initial queries</div><div class="value">${escapeHtml(budget.initialQueryBudget ?? 'n/a')}</div></div>
      <div class="card"><div class="label">V3 cycles</div><div class="value">${escapeHtml(budget.v3MaxChallengeCycles ?? 'n/a')}</div></div>
      <div class="card"><div class="label">Challenge search cycles</div><div class="value">${escapeHtml(budget.v3ChallengeSearchCycles ?? 'n/a')}</div></div>
      <div class="card"><div class="label">Saturation cycles</div><div class="value">${escapeHtml(budget.v3RequiredSaturationCycles ?? 'n/a')}</div></div>
      <div class="card"><div class="label">Stage duration</div><div class="value">${escapeHtml(summary.totalDurationMs ?? 0)}ms</div></div>
    </div>
    <p><span class="badge ${summary.timedOutStages?.length ? 'bad' : ''}">timeouts ${(summary.timedOutStages || []).length}</span><span class="badge ${summary.erroredStages?.length ? 'bad' : ''}">errors ${(summary.erroredStages || []).length}</span></p>
    ${renderStageEvents(summary.events || [])}
  </section>`;
}

function renderStageEvents(events) {
  if (!events.length) return '<p class="muted">No stage events recorded.</p>';
  return `<table><thead><tr><th>Stage</th><th>Status</th><th>Duration</th><th>Timeout</th><th>Metadata</th><th>Error</th></tr></thead><tbody>${events.map((event) => `<tr><td>${escapeHtml(event.stage)}</td><td>${escapeHtml(event.status)}</td><td>${escapeHtml(event.durationMs ?? 0)}ms</td><td>${escapeHtml(event.timeoutMs ?? 'n/a')}</td><td>${escapeHtml(event.metadata ? JSON.stringify(event.metadata) : '')}</td><td>${escapeHtml(event.error || '')}</td></tr>`).join('')}</tbody></table>`;
}

function renderV3Protocol(report) {
  if (!report.v3Protocol) return '';
  const participants = report.v3Protocol.participants || [];
  return `<section><h2>V3 Adversarial Protocol</h2>
    <div class="grid">
      <div class="card"><div class="label">Self-veto</div><div class="value">${escapeHtml(report.v3Protocol.selfVetoThreshold)}</div></div>
      <div class="card"><div class="label">Jury admission</div><div class="value">${escapeHtml(report.v3Protocol.juryAdmissionThreshold)}</div></div>
      <div class="card"><div class="label">Intensity</div><div class="value">${escapeHtml(report.v3Protocol.challengeIntensity || 'unknown')}</div></div>
      <div class="card"><div class="label">Max cycles</div><div class="value">${escapeHtml(report.v3Protocol.maxChallengeCycles)}</div></div>
      <div class="card"><div class="label">Search cycles</div><div class="value">${escapeHtml(report.v3Protocol.challengeSearchCycles ?? 0)}</div></div>
      <div class="card"><div class="label">Degradations</div><div>${badges(report.degradationStatus?.v3ProtocolDegradations || [], 'none')}</div></div>
    </div>
    <p>${participants.map((participant) => `<span class="badge ${participant.realIdentity === false ? 'bad' : ''}">${escapeHtml(participant.label)} · ${escapeHtml(participant.model || 'unknown')} · ${participant.realIdentity === false ? 'simulated seat' : 'real seat'}</span>`).join('')}</p>
  </section>`;
}

function renderFinalAggregation(finalAggregation) {
  if (!finalAggregation) return '';
  return `<section><h2>V3 Final Aggregation</h2>
    <div class="grid">
      <div class="card"><div class="label">Final Score</div><div class="score">${escapeHtml(finalAggregation.finalTruthScore)}</div></div>
      <div class="card"><div class="label">Truth Band</div><div class="value">${escapeHtml(finalAggregation.finalTruthBand?.label || finalAggregation.finalVerdict)}</div></div>
      <div class="card"><div class="label">Agreement</div><div class="value">${escapeHtml(finalAggregation.agreementLevel)}</div></div>
      <div class="card"><div class="label">Indictments</div><div class="value">${escapeHtml(finalAggregation.inputSummary?.indictmentEntryCount ?? 0)}</div></div>
      <div class="card"><div class="label">Max Risk Impact</div><div class="value">${escapeHtml(finalAggregation.indictmentRiskSummary?.maxRiskImpactScore ?? 0)}</div></div>
    </div>
    ${renderFinalVerdicts(finalAggregation.modelVerdicts || [])}
  </section>`;
}

function renderFinalVerdicts(verdicts) {
  if (!verdicts.length) return '<p class="muted">No final model verdicts recorded.</p>';
  return `<table><thead><tr><th>Model</th><th>Score</th><th>Reason</th></tr></thead><tbody>${verdicts.map((verdict) => `<tr><td>${escapeHtml(verdict.model)}</td><td>${escapeHtml(verdict.finalScore)}</td><td>${escapeHtml(verdict.summaryReasonClaim)}</td></tr>`).join('')}</tbody></table>`;
}

function renderEventIndictments(room) {
  if (!room) return '';
  return `<section><h2>V3 Event Indictment Room</h2>
    <div class="grid">
      <div class="card"><div class="label">Entries</div><div class="value">${escapeHtml((room.entries || []).length)}</div></div>
      <div class="card"><div class="label">Rejections</div><div class="value">${escapeHtml((room.rejections || []).length)}</div></div>
      <div class="card"><div class="label">Meta-Verdicts</div><div class="value">${escapeHtml((room.metaVerdicts || []).length)}</div></div>
    </div>
    <p class="muted">Room Hash: <code>${escapeHtml(room.roomHash || '')}</code></p>
    ${renderIndictmentEntries(room.entries || [])}
  </section>`;
}

function renderClaimIndictments(room, convergence) {
  if (!room) return '<p class="muted">No V3 indictment room recorded.</p>';
  return `<p><span class="badge">entries ${escapeHtml((room.entries || []).length)}</span><span class="badge">rejections ${escapeHtml((room.rejections || []).length)}</span><span class="badge ${convergence?.saturationReached ? '' : 'warn'}">saturation ${escapeHtml(Boolean(convergence?.saturationReached))}</span><span class="badge ${convergence?.stoppedByHardCap ? 'bad' : ''}">hard cap ${escapeHtml(Boolean(convergence?.stoppedByHardCap))}</span></p>
    ${renderIndictmentEntries(room.entries || [])}
    ${renderConvergenceV3(convergence)}`;
}

function renderIndictmentEntries(entries) {
  if (!entries.length) return '<p class="muted">No admitted indictment entries.</p>';
  return `<table><thead><tr><th>ID</th><th>Challenge</th><th>Validity</th><th>Severity / Risk</th></tr></thead><tbody>${entries.map((entry) => `<tr><td>${escapeHtml(entry.id)}</td><td>${escapeHtml(entry.challengeText)}<br><span class="muted">evidence: ${escapeHtml((entry.citedEvidenceIds || []).join(', ') || 'none')} · targets: ${escapeHtml((entry.targetEvidenceIds || []).join(', ') || 'none')}</span></td><td>${escapeHtml(entry.challengeValidityScore ?? 'n/a')}<br><span class="muted">raw=${escapeHtml(entry.rawChallengeValidityScore ?? 'n/a')}, challenger=${escapeHtml(entry.challengerSelfScore ?? 'n/a')}, juryAvg=${escapeHtml(entry.jurorAvgScore ?? 'n/a')}</span></td><td>severity=${escapeHtml(entry.challengeSeverityScore ?? entry.severity?.avgScore ?? 'n/a')} raw=${escapeHtml(entry.rawChallengeSeverityScore ?? 'n/a')}<br><span class="muted">risk=${escapeHtml(entry.riskImpactScore ?? 'n/a')}, support=${escapeHtml(entry.falsificationStatus || 'unaddressed')}, coverage=${escapeHtml(entry.supportCoverage?.coverageRatio ?? 1)}, multiplier=${escapeHtml(entry.supportObligationAdjustment?.severityMultiplier ?? 1)}</span></td></tr>`).join('')}</tbody></table>`;
}

function renderConvergenceV3(convergence) {
  const rounds = convergence?.rounds || [];
  if (!rounds.length) return '<p class="muted">No V3 convergence rounds recorded.</p>';
  return `<ul>${rounds.map((round) => `<li>Round ${escapeHtml(round.round)}: ${escapeHtml(round.challengerModel)} → ${escapeHtml(round.outcome)}${round.entryId ? ` (${escapeHtml(round.entryId)})` : ''}</li>`).join('')}</ul>`;
}

function renderClaim(claimReport) {
  const consensus = claimReport.modelConsensus || {};
  const profile = claimReport.evidenceQualityProfile || claimReport.evidenceRoom?.evidenceQualityProfile || {};
  return `<section>
    <h2>Claim ${escapeHtml(claimReport.claim?.id || '')}</h2>
    <p>${escapeHtml(claimReport.claim?.text || '')}</p>
    <p class="muted">ZH: ${escapeHtml(claimReport.claim?.textZh || claimReport.claim?.text || '')}<br>EN: ${escapeHtml(claimReport.claim?.textEn || claimReport.claim?.text || '')}<br>type=${escapeHtml(claimReport.claim?.claimType || 'current_news')} · mode=${escapeHtml(claimReport.claim?.claimMode || 'current_event')} · domain=${escapeHtml(claimReport.claim?.knowledgeDomain || 'news')} · translation=${escapeHtml(claimReport.claim?.translationAlignment || 'unchecked')}<br>reference=${escapeHtml(claimReport.claim?.referenceTime || 'n/a')} · temporal=${escapeHtml(claimReport.claim?.temporalExpression || 'n/a')}</p>
    <p><span class="badge">prior support ${escapeHtml(claimReport.priorSupportScore ?? 'n/a')}</span><span class="badge">${escapeHtml(claimReport.priorSupportBand?.label || claimReport.priorSupportVerdict || 'n/a')}</span>${(claimReport.verdictModifiers || []).map((modifier) => `<span class="badge warn">${escapeHtml(modifier)}</span>`).join('')}</p>
    <div class="grid">
      <div class="card"><div class="label">Consensus</div><div class="value">${escapeHtml(consensus.agreementLevel || 'n/a')}</div><p>${escapeHtml(consensus.consensusNote || '')}</p></div>
      <div class="card"><div class="label">Evidence</div><div class="value">${escapeHtml(profile.evidenceCount ?? 0)}</div><p class="muted">support/refute: ${escapeHtml((claimReport.evidenceRoom?.supportingEvidence || []).length)} / ${escapeHtml((claimReport.evidenceRoom?.refutingEvidence || []).length)}<br>screening rejected: ${escapeHtml(claimReport.evidenceRoom?.rejectedEvidenceCount || 0)} · strong support: ${escapeHtml((claimReport.evidenceRoom?.strongSupportObligations || []).length)}</p></div>
      <div class="card"><div class="label">Information Screening</div><div class="value">${escapeHtml((claimReport.evidenceRoom?.screeningLog || []).length)}</div><p class="muted">policy: ${escapeHtml(claimReport.evidenceRoom?.admissionPolicy || 'unknown')}<br>duplicates: ${escapeHtml(profile.duplicateCount ?? 0)}</p></div>
    </div>
    ${renderSemanticLedger(claimReport.semanticTruthScore)}
    <h3>Model Consensus</h3>
    ${renderConsensus(consensus)}
    <h3>Evidence Room</h3>
    ${renderEvidence(claimReport.evidenceRoom?.evidences || [])}
    <h3>V3 Indictment Room / Jury Trace</h3>
    ${renderClaimIndictments(claimReport.indictmentRoom, claimReport.convergenceTraceV3)}
    <h3>Why Not Higher</h3>
    ${renderList(claimReport.whyNotHigher || [])}
    <h3>Why Not Lower</h3>
    ${renderList(claimReport.whyNotLower || [])}
  </section>`;
}

function renderConsensus(consensus) {
  const results = consensus.verifierResults || [];
  if (!results.length) return '<p class="muted">No verifier results recorded.</p>';
  return `<table><thead><tr><th>Role</th><th>Model</th><th>Verdict</th><th>Request</th><th>Shard</th></tr></thead><tbody>${results.map((result) => `<tr><td>${escapeHtml(result.role)}</td><td>${escapeHtml(result.model)}</td><td>${escapeHtml(result.verdict)} / ${escapeHtml(result.score)}</td><td><code>${escapeHtml(result.gonkaRequestId || 'requestIdUnavailable')}</code></td><td>${escapeHtml(result.shardId || 'n/a')}</td></tr>`).join('')}</tbody></table>`;
}

function renderEvidence(evidences) {
  if (!evidences.length) return '<p class="muted">No evidence collected.</p>';
  return evidences.map((evidence) => `<div class="evidence"><p><strong>${escapeHtml(evidence.id)}:</strong> <a href="${safeUrlAttribute(evidence.url)}">${escapeHtml(evidence.title)}</a></p><p class="muted">${escapeHtml(evidence.domain)} · ${escapeHtml(evidence.sourceType)} / ${escapeHtml(evidence.sourceTier)} · ${escapeHtml(evidence.relation)} · trust ${escapeHtml(evidence.trustTier || 'open_web')} · weight ${escapeHtml(evidence.sourceWeight ?? 'unset')} · lane ${escapeHtml(evidence.searchLane || 'open_web')} · screening ${escapeHtml(evidence.relevanceScore)} (${escapeHtml(evidence.relevanceGate)}) · cluster ${escapeHtml(evidence.clusterId || 'n/a')}${evidence.duplicateOf ? ` duplicateOf=${escapeHtml(evidence.duplicateOf)}` : ''}</p>${evidence.selectionReason ? `<p><strong>Selection:</strong> ${escapeHtml(evidence.selectionReason)}</p>` : ''}<p>${escapeHtml(evidence.snippet || '')}</p></div>`).join('');
}

function renderAnchor(anchor) {
  if (!anchor) return '<p class="muted">No anchor recorded.</p>';
  return `<div class="card"><p><span class="badge">${escapeHtml(anchor.method)}</span><span class="badge ${anchor.status === 'anchored' ? '' : 'warn'}">${escapeHtml(anchor.status || 'recorded')}</span></p><p>Anchored At: ${escapeHtml(anchor.anchoredAt || '')}</p>${anchor.txHash ? `<p>Tx Hash: <code>${escapeHtml(anchor.txHash)}</code></p>` : ''}${anchor.explorerUrl ? `<p><a href="${safeUrlAttribute(anchor.explorerUrl)}">Explorer</a></p>` : ''}${anchor.timestampProof ? `<p>Timestamp Proof: <code>${escapeHtml(anchor.timestampProof)}</code></p>` : ''}</div>`;
}

function renderTraces(traces) {
  if (!traces.length) return '<p class="muted">No model traces recorded.</p>';
  return `<table><thead><tr><th>Role</th><th>Provider/Model</th><th>Request</th><th>Shard</th><th>Latency</th><th>Fallback</th></tr></thead><tbody>${traces.map((trace) => `<tr><td>${escapeHtml(trace.role)}</td><td>${escapeHtml(trace.provider || 'unknown')} / ${escapeHtml(trace.model || 'unknown')}</td><td><code>${escapeHtml(trace.requestId || 'requestIdUnavailable')}</code></td><td>${escapeHtml(trace.shardId || 'n/a')}</td><td>${escapeHtml(trace.latencyMs ?? 'n/a')}ms</td><td>${escapeHtml(Boolean(trace.fallback))}</td></tr>`).join('')}</tbody></table>`;
}

function renderList(items) {
  if (!items.length) return '<p class="muted">None.</p>';
  return `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
}

function badges(items, empty) {
  if (!items.length) return escapeHtml(empty);
  return items.map((item) => `<span class="badge">${escapeHtml(item)}</span>`).join('');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttribute(value) {
  return escapeHtml(value).replace(/`/g, '&#96;');
}

function safeUrlAttribute(value) {
  try {
    const url = new URL(String(value || ''));
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return escapeAttribute(url.href);
  } catch {
    return '';
  }
}
