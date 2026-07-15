export function createTaskSnapshot() {
  return {
    claims: {}, models: {}, evidences: {}, challengeRounds: {}, indictments: {}, rejections: [], inferenceSteps: {},
    finalAggregation: null, truthScore: null, verdict: null, verificationConfidence: null, compliance: null,
    warnings: [], activities: [], degradationStatus: null, reliabilityStatus: null,
  };
}

export function reduceTaskSnapshot(snapshot = createTaskSnapshot(), event) {
  const next = snapshot;
  const payload = event.payload || {};
  if (!next.activities.some((item) => item.id === event.id)) {
    next.activities.push(activityFromEvent(event));
    if (next.activities.length > 300) next.activities.splice(0, next.activities.length - 300);
  }

  switch (event.type) {
    case 'claim.extracted': {
      const claim = payload.claim || {};
      if (claim.id) next.claims[claim.id] = { ...(next.claims[claim.id] || {}), ...claim, status: 'extracted', index: payload.index, total: payload.total };
      break;
    }
    case 'claim.started':
    case 'claim.completed':
    case 'claim.failed':
    case 'claim.converged':
    case 'claim.hard_cap_reached': {
      const id = event.claimId || payload.claimId;
      if (id) next.claims[id] = { ...(next.claims[id] || { id }), status: event.type.split('.')[1], ...payload };
      break;
    }
    case 'evidence.added':
    case 'evidence.updated': {
      const evidence = payload.evidence || {};
      const key = evidence.id ? `${evidence.claimId || event.claimId || ''}:${evidence.id}` : evidence.url;
      if (key) next.evidences[key] = { ...(next.evidences[key] || {}), ...evidence };
      break;
    }
    case 'model.role_assigned':
    case 'model.call_started':
    case 'model.call_completed':
    case 'model.call_failed':
    case 'model.output': {
      const model = event.model || {};
      const key = model.label || model.modelId || payload.model || 'unknown';
      next.models[key] = { ...(next.models[key] || {}), ...model, ...payload, status: event.type === 'model.role_assigned' ? payload.status || 'waiting' : modelStatus(event.type) };
      if (payload.stepId) next.inferenceSteps[payload.stepId] = { ...(next.inferenceSteps[payload.stepId] || {}), ...payload, stepId: payload.stepId, stage: payload.stage || event.stage, claimId: payload.claimId || event.claimId || null, model: payload.model || model.modelId, role: payload.role || model.role, status: payload.status || (event.type.endsWith('started') ? 'started' : event.type.endsWith('failed') ? 'failed' : 'ok'), createdAt: payload.createdAt || event.timestamp };
      break;
    }
    case 'challenge.started':
    case 'challenge.proposed':
    case 'jury.started':
    case 'jury.verdict': {
      const key = `${event.claimId || payload.claimId || 'event'}:${payload.round ?? 0}`;
      const round = next.challengeRounds[key] || { claimId: event.claimId, round: payload.round ?? 0, jurors: [] };
      if (event.type === 'challenge.started') Object.assign(round, payload, { status: 'challenging', challenger: event.model, challengerModel: event.model?.label });
      if (event.type === 'challenge.proposed') Object.assign(round, payload, { status: 'waiting_jury', challenger: event.model, challengerModel: event.model?.label, challengerReason: payload.reasonClaim });
      if (event.type === 'jury.started') {
        round.status = 'jury_review';
        round.jurors = (payload.jurors || round.jurors || []).map((juror, index) => round.jurors?.[index] || { model: juror });
      }
      if (event.type === 'jury.verdict') {
        const jurorKey = event.model?.label || String(payload.jurorIndex ?? round.jurors.length);
        const index = round.jurors.findIndex((item) => (item.model?.label || String(item.jurorIndex)) === jurorKey);
        const item = { ...payload, model: event.model };
        if (index >= 0) round.jurors[index] = item; else round.jurors.push(item);
      }
      next.challengeRounds[key] = round;
      break;
    }
    case 'challenge.admitted': {
      const entry = payload.entry || payload;
      if (entry.id) next.indictments[entry.id] = { ...(next.indictments[entry.id] || {}), ...entry, status: 'admitted' };
      updateRoundOutcome(next, event, 'admitted', { entry });
      break;
    }
    case 'challenge.self_vetoed':
    case 'challenge.gave_up':
    case 'challenge.jury_rejected':
    case 'challenge.duplicate_rejected':
      addRejection(next, event);
      updateRoundOutcome(next, event, payload.rejectionType || event.type.split('.')[1]);
      break;
    case 'severity.model_scored': {
      const entry = next.indictments[payload.entryId] || { id: payload.entryId };
      entry.severityScores = payload.completedScores || [...(entry.severityScores || []), payload.modelScore];
      entry.challengeSeverityScore = payload.currentAverage;
      entry.severity = { ...(entry.severity || {}), scores: entry.severityScores, avgScore: payload.currentAverage, disagreement: payload.disagreement };
      if (payload.riskImpactScore !== undefined) entry.riskImpactScore = payload.riskImpactScore;
      next.indictments[payload.entryId] = entry;
      break;
    }
    case 'severity.completed': {
      const entry = next.indictments[payload.entryId] || { id: payload.entryId, claimId: event.claimId };
      Object.assign(entry, payload, { severity: { ...(entry.severity || {}), scores: payload.scores, avgScore: payload.avgScore, rawAvgScore: payload.rawChallengeSeverityScore, severityMultiplier: payload.severityMultiplier, supportCoverageRatio: payload.supportCoverageRatio, disagreement: payload.disagreement } });
      next.indictments[payload.entryId] = entry;
      break;
    }
    case 'truth_score.ready':
      next.finalAggregation = payload;
      next.truthScore = payload.truthScore;
      next.verdict = payload.verdict;
      next.verificationConfidence = payload.verificationConfidence;
      break;
    case 'task.warning':
      next.warnings.push(payload);
      break;
    case 'task.completed':
      next.degradationStatus = payload.degradationStatus || next.degradationStatus;
      next.reliabilityStatus = payload.reliabilityStatus || next.reliabilityStatus;
      next.compliance = payload.compliance || next.compliance;
      break;
    case 'task.snapshot':
      return { ...next, ...(payload.snapshot || {}) };
    default:
      break;
  }
  return next;
}

function updateRoundOutcome(snapshot, event, outcome, extra = {}) {
  const payload = event.payload || {};
  const key = `${event.claimId || payload.claimId || 'event'}:${payload.round ?? 0}`;
  snapshot.challengeRounds[key] = { ...(snapshot.challengeRounds[key] || {}), claimId: event.claimId, round: payload.round ?? 0, outcome, status: outcome, ...extra };
}

function addRejection(snapshot, event) {
  const payload = event.payload || {};
  const record = { ...payload, claimId: event.claimId, rejectionType: payload.rejectionType || event.type.split('.')[1] };
  const key = `${record.claimId}:${record.round}:${record.rejectionType}:${record.challengeText}`;
  if (!snapshot.rejections.some((item) => item._key === key)) snapshot.rejections.push({ ...record, _key: key });
}

function modelStatus(type) {
  if (type.endsWith('started')) return 'running';
  if (type.endsWith('failed')) return 'failed';
  return 'completed';
}

function activityFromEvent(event) {
  return { id: event.id, type: event.type, timestamp: event.timestamp, stage: event.stage, claimId: event.claimId, model: event.model, payload: event.payload };
}
