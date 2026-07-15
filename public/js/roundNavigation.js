export function selectRoundPage(rounds = [], selectedRound) {
  if (!rounds.length) return { round: null, index: -1, total: 0 };
  const ordered = [...rounds].sort((left, right) => Number(left.round || 0) - Number(right.round || 0));
  const requested = Number(selectedRound);
  const requestedIndex = Number.isFinite(requested)
    ? ordered.findIndex((item) => Number(item.round) === requested)
    : -1;
  const index = requestedIndex >= 0 ? requestedIndex : ordered.length - 1;
  return { round: ordered[index], index, total: ordered.length };
}

export function judgeSeatLetter(label) {
  const match = String(label || '').toLowerCase().match(/judge[_\s-]*([abc])/);
  return match ? match[1].toUpperCase() : '--';
}

export function roundPhase(round = {}, selfThreshold = 58) {
  if (round.outcome) return 'complete';
  const selfScore = Number(round.challengerSelfScore);
  const selfScored = Number.isFinite(selfScore);
  if (!selfScored || round.status === 'challenging') return 'challenge';
  if (selfScore < selfThreshold || round.giveUp) return 'self_review';
  const scoredJurors = (round.jurors || []).filter((juror) => Number.isFinite(Number(juror?.confidenceScore))).length;
  if (scoredJurors === 0) return 'jury_waiting';
  if (scoredJurors < 2) return 'jury_partial';
  return 'decision';
}

export function seatStage(stage, taskStatus) {
  if (taskStatus === 'completed') return 'complete';
  if (stage === 'v3_challenge_jury') return 'hearing';
  if (stage === 'severity') return 'severity';
  if (stage === 'final_aggregation') return 'final';
  if (['anchor', 'report_write'].includes(stage)) return 'complete';
  return 'waiting';
}
