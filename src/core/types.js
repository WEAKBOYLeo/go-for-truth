export const VERDICTS = ['supported', 'likely_supported', 'uncertain', 'likely_refuted', 'refuted'];

export const FAILURE_MODES = ['time', 'number', 'source', 'quote', 'causal', 'semantic', 'identity', 'other'];

export function verdictFromScore(score) {
  if (score >= 80) return 'supported';
  if (score >= 60) return 'likely_supported';
  if (score >= 40) return 'uncertain';
  if (score >= 20) return 'likely_refuted';
  return 'refuted';
}
