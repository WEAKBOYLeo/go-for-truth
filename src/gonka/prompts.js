import { buildPromptBundle, buildSystemPrompt, buildRolePrompt, promptMetadata, promptRegistrySummary } from '../prompts/promptRegistry.js';

export { buildPromptBundle, promptMetadata, promptRegistrySummary };

export function systemPrompt(role = 'verifier') {
  return buildSystemPrompt(role);
}

export function claimExtractionPrompt(inputText, context = {}) {
  return buildRolePrompt('claim_extractor', { inputText, ...context });
}

export function informationScreeningPrompt(context) {
  return buildRolePrompt('information_screener', context);
}

export function challengePrompt(claim, evidenceRoom) {
  return buildRolePrompt('challenger', { claim, evidenceRoom });
}

export function rebuttalPrompt(claim, challenge, evidenceRoom) {
  return buildRolePrompt('rebuttal_reviewer', { claim, challenge, evidenceRoom });
}

export function verifyPrompt(claim, evidenceRoom) {
  return buildRolePrompt('verifier', { claim, evidenceRoom });
}

export function aggregationPrompt(claimReport) {
  return buildRolePrompt('final_aggregator', { pendingItem: { claimReport } });
}

export function metaVerdictPrompt({ claim, evidenceRoom, pendingItem, role, budget = {}, modelIdentity }) {
  return buildRolePrompt(role, { claim, evidenceRoom, pendingItem: { ...pendingItem, budget, modelIdentity } });
}
