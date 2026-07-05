import { hashObject } from '../audit/hash.js';
import { createSequenceId } from '../utils/ids.js';
import { claimExtractionPrompt, systemPrompt } from '../gonka/prompts.js';

const CATEGORIES = new Set(['event', 'number', 'quote', 'causal', 'identity', 'other']);
const IMPORTANCE = new Set(['high', 'medium', 'low']);

export async function extractClaims(verificationInput, modelProvider, traces, warnings) {
  const { json, trace } = await modelProvider.completeJson({
    role: 'claim_extractor',
    messages: [
      { role: 'system', content: systemPrompt() },
      { role: 'user', content: claimExtractionPrompt(verificationInput.normalizedText) },
    ],
  });
  traces.push(trace);

  const rawClaims = Array.isArray(json.claims) ? json.claims : [];
  const claims = rawClaims
    .filter((claim) => claim?.text && String(claim.text).trim().length > 4)
    .slice(0, 3)
    .map((claim, index) => {
      const normalized = {
        id: createSequenceId('claim', index),
        text: String(claim.text).trim(),
        category: CATEGORIES.has(claim.category) ? claim.category : 'other',
        importance: IMPORTANCE.has(claim.importance) ? claim.importance : 'medium',
      };
      return { ...normalized, hash: hashObject(normalized) };
    });

  if (claims.length === 0) warnings.push('No externally verifiable claim could be extracted.');
  return claims;
}
