export const VERDICTS = ['supported', 'likely_supported', 'uncertain', 'likely_refuted', 'refuted'];

export const FAILURE_MODES = ['time', 'number', 'source', 'quote', 'causal', 'semantic', 'identity', 'other'];

import { verdictFromUnifiedScore } from '../scoring/scoreSemantics.js';

export function verdictFromScore(score) {
  return verdictFromUnifiedScore(score);
}
