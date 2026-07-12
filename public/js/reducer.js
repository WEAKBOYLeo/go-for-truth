export function reduceEvent(state, event) {
  if (!event?.id || state.seenEventIds.has(event.id)) return state;
  state.seenEventIds.add(event.id);
  state.lastEventId = event.id;
  const payload = event.payload || {};
  state.activities.push(event);
  if (state.activities.length > 300) state.activities.splice(0, state.activities.length - 300);

  if (event.type === 'stage.started') state.task.currentStage = event.stage;
  if (event.type === 'task.started') state.task.status = 'running';
  if (event.type === 'task.completed') { state.task.status = 'completed'; state.degradationStatus = payload.degradationStatus; state.reliabilityStatus = payload.reliabilityStatus; }
  if (event.type === 'task.failed') { state.task.status = 'failed'; state.error = payload; }
  if (event.type === 'task.warning') state.warnings.push(payload);

  if (event.type === 'claim.extracted') {
    const claim = payload.claim || {};
    if (claim.id) state.claims[claim.id] = { ...(state.claims[claim.id] || {}), ...claim, status: 'extracted', index: payload.index, total: payload.total };
    if (state.activeClaimId === 'all' && Object.keys(state.claims).length === 1) state.activeClaimId = claim.id;
  }
  if (['claim.started','claim.completed','claim.failed','claim.converged','claim.hard_cap_reached'].includes(event.type)) {
    const id = event.claimId || payload.claimId;
    if (id) state.claims[id] = { ...(state.claims[id] || { id }), ...payload, status: event.type.split('.')[1] };
  }
  if (['evidence.added','evidence.updated'].includes(event.type)) {
    const evidence = payload.evidence || {};
    const key = evidence.id ? `${evidence.claimId || event.claimId}:${evidence.id}` : evidence.url;
    if (key) state.evidences[key] = { ...(state.evidences[key] || {}), ...evidence };
  }
  if (event.type.startsWith('model.')) {
    const model = event.model || {};
    const key = model.label || model.modelId || 'unknown';
    state.models[key] = { ...(state.models[key] || {}), ...model, ...payload, status: event.type.endsWith('failed') ? 'failed' : event.type.endsWith('started') ? 'running' : 'completed' };
    if (payload.stepId) state.inferenceSteps[payload.stepId] = { ...(state.inferenceSteps[payload.stepId] || {}), ...payload, stepId: payload.stepId, stage: payload.stage || event.stage, claimId: payload.claimId || event.claimId || null, role: payload.role || model.role, model: payload.model || model.modelId, status: payload.status || (event.type.endsWith('started') ? 'started' : event.type.endsWith('failed') ? 'failed' : 'ok'), createdAt: payload.createdAt || event.timestamp };
  }
  if (['challenge.started','challenge.proposed','jury.started','jury.verdict'].includes(event.type)) updateRound(state, event);
  if (event.type === 'challenge.admitted') {
    const entry = payload.entry || payload;
    if (entry.id) state.indictments[entry.id] = { ...(state.indictments[entry.id] || {}), ...entry, status: 'admitted' };
    setRoundOutcome(state, event, 'admitted');
  }
  if (['challenge.self_vetoed','challenge.jury_rejected','challenge.duplicate_rejected'].includes(event.type)) {
    const record = { ...payload, claimId: event.claimId, rejectionType: event.type.split('.')[1] };
    const key = `${record.claimId}:${record.round}:${record.rejectionType}:${record.challengeText}`;
    if (!state.rejections.some((item) => item._key === key)) state.rejections.push({ ...record, _key: key });
    setRoundOutcome(state, event, record.rejectionType);
  }
  if (event.type === 'severity.model_scored') {
    const entry = state.indictments[payload.entryId] || { id: payload.entryId, claimId: event.claimId };
    entry.severityScores = payload.completedScores || [...(entry.severityScores || []), payload.modelScore];
    entry.challengeSeverityScore = payload.currentAverage;
    entry.severity = { ...(entry.severity || {}), scores: entry.severityScores, avgScore: payload.currentAverage, disagreement: payload.disagreement };
    state.indictments[payload.entryId] = entry;
  }
  if (event.type === 'severity.completed') {
    const entry = state.indictments[payload.entryId] || { id: payload.entryId, claimId: event.claimId };
    Object.assign(entry, payload, { severity: { scores: payload.scores, avgScore: payload.avgScore, disagreement: payload.disagreement } });
    state.indictments[payload.entryId] = entry;
  }
  if (event.type === 'truth_score.ready') state.finalResult = payload;
  if (event.type === 'report.ready') state.reportUrls = payload.urls;
  return state;
}

export function hydrateSnapshot(state, data) {
  state.task = { ...state.task, id: data.taskId, status: data.status, currentStage: data.currentStage, createdAt: data.createdAt, startedAt: data.startedAt, completedAt: data.completedAt, progress: data.progress || {} };
  const snapshot = data.snapshot || {};
  for (const key of ['claims','models','evidences','challengeRounds','indictments','inferenceSteps']) state[key] = { ...state[key], ...(snapshot[key] || {}) };
  state.rejections = snapshot.rejections || state.rejections;
  state.activities = snapshot.activities || state.activities;
  state.finalResult = snapshot.finalAggregation || state.finalResult;
  state.warnings = snapshot.warnings || state.warnings;
  state.degradationStatus = snapshot.degradationStatus || state.degradationStatus;
  state.reliabilityStatus = snapshot.reliabilityStatus || state.reliabilityStatus;
  state.compliance = snapshot.compliance || state.compliance;
  state.lastEventId = data.lastEventId || state.lastEventId;
  return state;
}

export function reconcileReport(state, report) {
  state.report = report;
  state.task.status = 'completed';
  state.degradationStatus = report.degradationStatus;
  state.reliabilityStatus = report.reliabilityStatus;
  state.compliance = report.compliance;
  state.inferenceSteps = Object.fromEntries((report.inferenceSteps || []).map((step) => [step.stepId, step]));
  state.finalResult = {
    truthScore: report.truthScore, verdict: report.overallVerdict,
    verificationConfidence: report.finalAggregation?.verificationConfidence ?? report.finalAggregation?.truthScoreCalculation?.verificationConfidence,
    agreementLevel: report.finalAggregation?.agreementLevel, modelVerdicts: report.finalAggregation?.modelVerdicts || [],
  };
  for (const claimReport of report.claims || []) {
    const claim = claimReport.claim || {};
    state.claims[claim.id] = { ...claim, status: 'completed', priorSupportScore: claimReport.priorSupportScore, semanticTruthScore: claimReport.semanticTruthScore };
    for (const evidence of claimReport.evidenceRoom?.evidences || []) state.evidences[`${claim.id}:${evidence.id}`] = evidence;
  }
  for (const entry of report.eventIndictmentRoom?.entries || []) state.indictments[entry.id] = entry;
  state.rejections = (report.eventIndictmentRoom?.rejections || []).map((item, index) => ({ ...item, _key: `report:${index}` }));
  return state;
}

function updateRound(state, event) {
  const p = event.payload || {}; const key = `${event.claimId || p.claimId}:${p.round ?? 0}`;
  const round = state.challengeRounds[key] || { claimId: event.claimId, round: p.round ?? 0, jurors: [] };
  if (event.type === 'challenge.proposed') Object.assign(round, p, { challenger: event.model, status: 'waiting_jury' });
  if (event.type === 'jury.started') round.status = 'jury_review';
  if (event.type === 'jury.verdict') {
    const item = { ...p, model: event.model }; const label = event.model?.label || String(p.jurorIndex);
    const index = round.jurors.findIndex((juror) => (juror.model?.label || String(juror.jurorIndex)) === label);
    if (index >= 0) round.jurors[index] = item; else round.jurors.push(item);
  }
  state.challengeRounds[key] = round;
}
function setRoundOutcome(state, event, outcome) { const p = event.payload || {}; const key = `${event.claimId || p.claimId}:${p.round ?? 0}`; state.challengeRounds[key] = { ...(state.challengeRounds[key] || {}), claimId: event.claimId, round: p.round ?? 0, outcome, status: outcome }; }
