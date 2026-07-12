import { hashObject } from '../audit/hash.js';
import { createSequenceId } from '../utils/ids.js';
import { claimExtractionPrompt, systemPrompt } from '../gonka/prompts.js';

const CATEGORIES = new Set(['event', 'number', 'quote', 'causal', 'identity', 'other']);
const IMPORTANCE = new Set(['high', 'medium', 'low']);

export async function extractClaims(verificationInput, modelProvider, traces, warnings, options = {}) {
  const result = await modelProvider.completeJson({
    role: 'claim_extractor', stage: 'extract_claims',
    messages: [
      { role: 'system', content: systemPrompt('claim_extractor') },
      { role: 'user', content: claimExtractionPrompt(verificationInput.normalizedText) },
    ],
  });
  const { json, trace } = result;
  traces.push(...(result.traces || [trace]));

  const rawClaims = Array.isArray(json.claims) ? json.claims : [];
  const claims = expandAtomicClaims(rawClaims, options.maxClaims || 3)
    .filter((claim) => claim?.text && String(claim.text).trim().length > 4)
    .slice(0, options.maxClaims || 3)
    .map((claim, index) => {
      const normalized = {
        id: createSequenceId('claim', index),
        text: String(claim.text).trim(),
        category: CATEGORIES.has(claim.category) ? claim.category : 'other',
        importance: IMPORTANCE.has(claim.importance) ? claim.importance : 'medium',
      };
      return { ...normalized, hash: hashObject(normalized) };
    });

  if (claims.length === 0) {
    warnings.push('No externally verifiable claim could be extracted; preserving the original input as an unverifiable claim for transparent scoring.');
    const fallback = {
      id: createSequenceId('claim', 0),
      text: verificationInput.normalizedText || verificationInput.rawInput,
      category: 'other',
      importance: 'medium',
    };
    return [{ ...fallback, hash: hashObject(fallback) }];
  }
  return claims;
}

function expandAtomicClaims(rawClaims, maxClaims) {
  const expanded = [];
  for (const claim of rawClaims) {
    const text = String(claim?.text || '').trim();
    if (!text) continue;
    const parts = splitCompositeClaim(text);
    if (parts.length <= 1) {
      expanded.push(claim);
    } else {
      expanded.push(...parts.map((part) => ({ ...claim, text: part })));
    }
    if (expanded.length >= maxClaims) break;
  }
  return expanded;
}

function splitCompositeClaim(text) {
  const incidentClaims = splitIncidentClaim(text);
  if (incidentClaims.length > 1) return incidentClaims;

  const protectedText = text
    .replace(/(\d+)\s*[,，]\s*(\d+)/g, '$1§COMMA§$2')
    .replace(/([0-9])\.([0-9])/g, '$1§DOT§$2');
  const parts = protectedText
    .split(/(?:[。；;]|，并且|, and | and |，且|，同时|，团队|，损失|，并|，由|，以及)/i)
    .map((part) => part.replace(/§COMMA§/g, ',').replace(/§DOT§/g, '.').trim())
    .filter((part) => part.length > 4);
  if (parts.length <= 1) return [text];
  return parts.map((part) => cleanupClaimPart(part)).filter(Boolean);
}

function splitIncidentClaim(text) {
  const parts = [];
  const attack = text.match(/(.+?)(?:昨天|今天|近日|近期)?遭到黑客攻击/);
  if (attack) parts.push(`${attack[1].trim()}遭到黑客攻击`);
  const loss = text.match(/损失\s*([^，。,；;]+?)(?:，|。|；|;|$)/);
  if (loss) parts.push(`损失金额为${loss[1].trim()}`);
  if (/团队[^，。；;]*删除公告/.test(text)) parts.push('团队删除公告');
  if (/试图隐瞒|隐瞒消息|隐瞒资金流出/.test(text)) parts.push('团队试图隐瞒消息');
  return [...new Set(parts)];
}

function cleanupClaimPart(part) {
  return part.replace(/^并且|^并|^且|^同时|^以及/, '').trim();
}
