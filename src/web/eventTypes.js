export const EVENT_TYPES = Object.freeze([
  'task.created', 'task.started', 'task.completed', 'task.failed', 'task.warning', 'task.snapshot',
  'stage.started', 'stage.completed', 'stage.failed', 'stage.timeout',
  'claim.extracted', 'claim.started', 'claim.completed', 'claim.failed', 'claim.converged', 'claim.hard_cap_reached',
  'search.started', 'search.completed', 'search.failed', 'evidence.added', 'evidence.updated', 'evidence.rejected',
  'model.role_assigned', 'model.call_started', 'model.call_completed', 'model.call_failed', 'model.output',
  'challenge.started', 'challenge.proposed', 'challenge.self_vetoed', 'challenge.gave_up', 'jury.started', 'jury.verdict',
  'challenge.admitted', 'challenge.jury_rejected', 'challenge.duplicate_rejected', 'challenge.cycle_limit_reached',
  'severity.started', 'severity.model_scored', 'severity.completed',
  'final_aggregation.started', 'final_aggregation.model_scored', 'final_aggregation.completed', 'truth_score.ready',
  'audit.anchor_started', 'audit.anchor_completed', 'report.ready',
]);

export const CRITICAL_EVENT_TYPES = new Set([
  'task.created', 'task.started', 'task.completed', 'task.failed', 'task.warning', 'task.snapshot',
  'stage.started', 'stage.completed', 'stage.failed', 'stage.timeout',
  'claim.extracted', 'challenge.admitted', 'challenge.cycle_limit_reached', 'truth_score.ready', 'report.ready',
]);
