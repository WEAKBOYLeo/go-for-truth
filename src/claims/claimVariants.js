import { hashObject } from '../audit/hash.js';
import { createSequenceId } from '../utils/ids.js';
import { enrichClaimTemporalContext } from './temporalContext.js';

const CLAIM_MODES = new Set(['current_event', 'stable_fact', 'scientific_fact']);
const KNOWLEDGE_DOMAINS = new Set(['natural_history', 'history', 'anthropology', 'medicine', 'general', 'news']);
const CATEGORIES = new Set(['event', 'number', 'quote', 'causal', 'identity', 'other']);
const IMPORTANCE = new Set(['high', 'medium', 'low']);

export function normalizeClaimRecord(rawClaim = {}, index = 0, options = {}) {
  const text = String(rawClaim.text || rawClaim.textOriginal || rawClaim.textZh || rawClaim.textEn || '').trim();
  const originalLanguage = rawClaim.originalLanguage || detectLanguage(text);
  const textZh = String(rawClaim.textZh || (originalLanguage === 'zh' ? text : '') || text).trim();
  const textEn = String(rawClaim.textEn || (originalLanguage === 'en' ? text : '') || text).trim();
  const claimMode = CLAIM_MODES.has(rawClaim.claimMode) ? rawClaim.claimMode : inferClaimMode(text);
  const knowledgeDomain = KNOWLEDGE_DOMAINS.has(rawClaim.knowledgeDomain)
    ? rawClaim.knowledgeDomain
    : inferKnowledgeDomain(`${textZh} ${textEn}`, claimMode);
  const normalized = enrichClaimTemporalContext({
    id: rawClaim.id || createSequenceId('claim', index),
    text,
    textOriginal: text,
    textZh,
    textEn,
    originalLanguage,
    translationAlignment: inferTranslationAlignment(textZh, textEn),
    claimMode,
    claimType: rawClaim.claimType,
    knowledgeDomain,
    category: CATEGORIES.has(rawClaim.category) ? rawClaim.category : 'other',
    importance: IMPORTANCE.has(rawClaim.importance) ? rawClaim.importance : 'medium',
    entities: normalizeStringArray(rawClaim.entities),
    invariantSlots: normalizeInvariantSlots(rawClaim.invariantSlots),
    temporalExpression: rawClaim.temporalExpression,
  }, options.referenceTime);
  return { ...normalized, hash: hashObject(normalized) };
}

export function claimTextForLanguage(claim, language) {
  if (language === 'zh') return claim.textZh || claim.textOriginal || claim.text;
  return claim.textEn || claim.textOriginal || claim.text;
}

export function inferClaimMode(text) {
  const value = String(text || '');
  if (/物种|分布|栖息|原生|灭绝|化石|taxonomy|species|habitat|endemic|distribution|疾病|症状|药物|医学|disease|medicine|history|历史|人类学|anthropology/i.test(value)) return 'stable_fact';
  if (/研究表明|实验|scientific|study|clinical|基因|化学|物理/i.test(value)) return 'scientific_fact';
  return 'current_event';
}

export function inferKnowledgeDomain(text, claimMode = inferClaimMode(text)) {
  const value = String(text || '');
  if (/物种|动物|植物|昆虫|鸟|鱼|栖息|分布|原生|灭绝|化石|taxonomy|species|habitat|endemic|distribution|island stick insect/i.test(value)) return 'natural_history';
  if (/疾病|症状|药物|治疗|诊断|医学|人体|disease|symptom|drug|treatment|medical|medicine/i.test(value)) return 'medicine';
  if (/人类学|族群|民族|文化演化|anthropology|ethnography/i.test(value)) return 'anthropology';
  if (/历史|王朝|战争|考古|年代|history|historical|archaeology/i.test(value)) return 'history';
  return claimMode === 'current_event' ? 'news' : 'general';
}

function detectLanguage(text) {
  return /[\p{Script=Han}]/u.test(String(text || '')) ? 'zh' : 'en';
}

function inferTranslationAlignment(textZh, textEn) {
  if (!textZh || !textEn || textZh === textEn) return 'unchecked';
  const zhNumbers = extractNumbers(textZh);
  const enNumbers = extractNumbers(textEn);
  if (zhNumbers.length || enNumbers.length) return arraysEqual(zhNumbers, enNumbers) ? 'aligned' : 'mismatch';
  return 'aligned';
}

function extractNumbers(text) {
  return (String(text).match(/\d+(?:[.,]\d+)?/g) || []).map((value) => value.replace(/,/g, '')).sort();
}

function arraysEqual(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function normalizeStringArray(value) {
  return Array.isArray(value) ? [...new Set(value.map(String).map((item) => item.trim()).filter(Boolean))].slice(0, 12) : [];
}

function normalizeInvariantSlots(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== null && String(item).trim()));
}
