import { lexicalOverlap } from './relevanceGate.js';

const REFUTE_PATTERNS = [
  /辟谣|不实|虚假|否认|澄清|没有发生|并未|未发生|错误|夸大|误导|并非|不是/,
  /false|fake|hoax|debunk|denied|not true|misleading|incorrect|no evidence|not the|does not|is not/i,
];

const DIRECT_SUPPORT_PATTERNS = [
  /生活在|分布于|原生于|栖息于/,
  /lives in|is endemic to|native to|distributed (?:in|across)|inhabits/i,
];

const REPORTING_SUPPORT_PATTERNS = [
  /确认|证实|公告|披露|报告|显示|发生|承认|官方|根据/,
  /confirmed|announced|reported|according to|shows|occurred|official/i,
];

const CONTEXT_PATTERNS = [
  /背景|分析|解释|时间线|观点|评论|可能|疑似|传闻|保护|研究/,
  /background|analysis|context|timeline|alleged|rumor|reportedly|conservation|research/i,
];

export function inferEvidenceRelation(claim, evidence) {
  return analyzeEvidenceRelation(claim, evidence).relation;
}

export function relationConfidence(claim, evidence) {
  return analyzeEvidenceRelation(claim, evidence).relationScore;
}

export function analyzeEvidenceRelation(claim, evidence) {
  const text = `${evidence.title || ''}\n${evidence.snippet || ''}`.trim();
  if (!text) return { relation: 'unknown', relationScore: 0, relationRationale: 'Evidence has no title or snippet to compare with the claim.' };

  const variants = [claim.text, claim.textZh, claim.textEn, claim.textOriginal].map(String).filter(Boolean);
  const relevance = Math.max(...variants.map((variant) => lexicalOverlap(variant, text)), 0);
  const anchored = evidence.relevanceGate === undefined
    ? relevance >= 0.08
    : evidence.relevanceSignals?.hasClaimAnchor !== false && evidence.relevanceGate === 'pass';
  const hasRefuteSignal = REFUTE_PATTERNS.some((pattern) => pattern.test(text));
  const hasDirectSupportSignal = DIRECT_SUPPORT_PATTERNS.some((pattern) => pattern.test(text));
  const hasReportingSupportSignal = REPORTING_SUPPORT_PATTERNS.some((pattern) => pattern.test(text));
  const hasContextSignal = CONTEXT_PATTERNS.some((pattern) => pattern.test(text));
  const score = buildRelationScore({ relevance, evidence });

  if (anchored && hasRefuteSignal && relevance >= 0.08) {
    return { relation: 'refutes', relationScore: score, relationRationale: `Direct refutation language matched an anchored Claim variant; lexical overlap=${round3(relevance)}.` };
  }
  if (anchored && hasDirectSupportSignal && relevance >= 0.1) {
    return { relation: 'supports', relationScore: score, relationRationale: `Direct support language matched an anchored Claim variant; lexical overlap=${round3(relevance)}.` };
  }
  if (anchored && hasReportingSupportSignal && relevance >= 0.2) {
    return { relation: 'supports', relationScore: score, relationRationale: `Reporting support language matched a strongly anchored Claim variant; lexical overlap=${round3(relevance)}.` };
  }
  if (anchored && (hasContextSignal || relevance >= 0.08)) {
    return { relation: 'context', relationScore: score, relationRationale: `Evidence is Claim-relevant context but lacks direct support/refutation; lexical overlap=${round3(relevance)}.` };
  }
  return { relation: 'unknown', relationScore: score, relationRationale: `Evidence lacks a direct anchored relation to the Claim; lexical overlap=${round3(relevance)}.` };
}

function buildRelationScore({ relevance, evidence }) {
  const sourceBoost = evidence.sourceType === 'official'
    ? 0.2
    : ['authority_media', 'authority_knowledge', 'media', 'security'].includes(evidence.sourceType)
      ? 0.12
      : 0;
  const scoreBoost = typeof evidence.searchScore === 'number' ? Math.min(0.15, Math.max(0, evidence.searchScore) * 0.15) : 0;
  return round3(Math.min(1, relevance + sourceBoost + scoreBoost));
}

function round3(value) {
  return Number(Number(value || 0).toFixed(3));
}
