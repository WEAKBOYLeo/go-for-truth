import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashObject, sha256 } from '../audit/hash.js';
import { createSequenceId } from '../utils/ids.js';
import { getDomain } from '../utils/domain.js';
import { analyzeEvidenceRelation } from './relation.js';
import { authorityMediaEvidenceMetadata, buildAuthoritySearchPlans } from './authorityMediaCatalog.js';
import { buildQueriesForClaim, normalizeSearchResponse } from './searchProvider.js';
import { enrichEvidenceQuality, buildEvidenceQualityProfile } from './evidenceQuality.js';
import { evaluateEvidenceRelevance, tokenize } from './relevanceGate.js';
import { buildStrongSupportObligations } from './supportObligations.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SOURCE_REPUTATION = readSourceReputation();

export async function buildEvidenceRoom(claim, input, searchProvider, warnings, queryPlan, options = {}) {
  const plannedQueries = queryPlan?.queries?.length
    ? queryPlan.queries
    : buildQueriesForClaim(claim, input).map((query, index) => ({ id: createSequenceId('q', index), query, type: 'direct', generatedFrom: 'legacy' }));

  const searchPlan = [...buildAuthoritySearchPlans(claim), ...plannedQueries];
  const rawEvidences = [];
  const queryLog = [];
  for (const plannedQuery of searchPlan) {
    const authoritySearch = ['authority_media', 'authority_knowledge'].includes(plannedQuery.type);
    const searchOptions = authoritySearch
      ? { maxResults: plannedQuery.type === 'authority_knowledge' ? 10 : 20, queryType: plannedQuery.type, topic: plannedQuery.type === 'authority_knowledge' ? 'general' : 'news', searchDepth: 'advanced', chunksPerSource: 3, includeDomains: plannedQuery.includeDomains }
      : { maxResults: options.searchResultsPerQuery || 5, queryType: plannedQuery.type };
    const searchedAt = new Date().toISOString();
    await options.eventSink?.emit({ type: 'search.started', stage: 'evidence_room', claimId: claim.id, payload: { queryId: plannedQuery.id, query: plannedQuery.query, queryType: plannedQuery.type, queryLanguage: plannedQuery.language, searchLane: plannedQuery.searchLane || 'open_web', includeDomainCount: searchOptions.includeDomains?.length || 0 } });
    const searchResponse = normalizeSearchResponse(await searchProvider.search(plannedQuery.query, searchOptions));
    await options.eventSink?.emit({ type: searchResponse.status === 'failed' ? 'search.failed' : 'search.completed', stage: 'evidence_room', claimId: claim.id, payload: { queryId: plannedQuery.id, query: plannedQuery.query, provider: searchResponse.provider, status: searchResponse.status, resultCount: searchResponse.results.length, latencyMs: searchResponse.latencyMs, errorType: searchResponse.errorType, errorMessage: searchResponse.errorMessage, searchLane: plannedQuery.searchLane || 'open_web' } });
    queryLog.push({
      queryId: plannedQuery.id,
      query: plannedQuery.query,
      type: plannedQuery.type,
      generatedFrom: plannedQuery.generatedFrom,
      searchLane: plannedQuery.searchLane || 'open_web',
      includeDomains: searchOptions.includeDomains,
      language: plannedQuery.language,
      searchedAt,
      provider: searchResponse.provider,
      status: searchResponse.status,
      resultCount: searchResponse.results.length,
      errorType: searchResponse.errorType,
      errorMessage: searchResponse.errorMessage,
      latencyMs: searchResponse.latencyMs,
      attempts: searchResponse.attempts,
      rejectedCount: 0,
      lowRelevanceCount: 0,
    });
    if (searchResponse.status === 'failed') pushWarningOnce(warnings, `Search failed for ${plannedQuery.id}: ${searchResponse.errorType || 'unknown'} ${searchResponse.errorMessage || ''}`.trim());
    rawEvidences.push(...searchResponse.results.map((result) => ({ ...result, queryId: plannedQuery.id, queryType: plannedQuery.type, searchLane: plannedQuery.searchLane || 'open_web' })));
  }

  const room = buildEvidenceRoomFromRaw({ claim, rawEvidences, queryLog, maxEvidence: options.maxEvidence || 12 });
  await emitRoomEvidence(options.eventSink, claim.id, room, 'evidence_room');
  return room;
}

export async function appendEvidenceFromQueries(evidenceRoom, claim, followUpPlan, searchProvider, options = {}) {
  const rawEvidences = [];
  const queryLog = [...evidenceRoom.queryLog];
  for (const plannedQuery of followUpPlan.queries || []) {
    const searchedAt = new Date().toISOString();
    await options.eventSink?.emit({ type: 'search.started', stage: 'follow_up_search', claimId: claim.id, payload: { queryId: plannedQuery.id, query: plannedQuery.query, queryType: plannedQuery.type, challengeId: followUpPlan.challengeId } });
    const searchResponse = normalizeSearchResponse(await searchProvider.search(plannedQuery.query, { maxResults: options.searchResultsPerQuery || 4, queryType: plannedQuery.type }));
    await options.eventSink?.emit({ type: searchResponse.status === 'failed' ? 'search.failed' : 'search.completed', stage: 'follow_up_search', claimId: claim.id, payload: { queryId: plannedQuery.id, query: plannedQuery.query, provider: searchResponse.provider, status: searchResponse.status, resultCount: searchResponse.results.length, latencyMs: searchResponse.latencyMs, errorType: searchResponse.errorType, errorMessage: searchResponse.errorMessage } });
    queryLog.push({
      queryId: plannedQuery.id,
      query: plannedQuery.query,
      type: plannedQuery.type,
      generatedFrom: plannedQuery.generatedFrom,
      challengeId: followUpPlan.challengeId,
      searchedAt,
      provider: searchResponse.provider,
      status: searchResponse.status,
      resultCount: searchResponse.results.length,
      errorType: searchResponse.errorType,
      errorMessage: searchResponse.errorMessage,
      latencyMs: searchResponse.latencyMs,
      attempts: searchResponse.attempts,
      rejectedCount: 0,
      lowRelevanceCount: 0,
    });
    if (searchResponse.status === 'failed') pushWarningOnce(options.warnings || [], `Follow-up search failed for ${plannedQuery.id}: ${searchResponse.errorType || 'unknown'} ${searchResponse.errorMessage || ''}`.trim());
    rawEvidences.push(...searchResponse.results.map((result) => ({ ...result, queryId: plannedQuery.id, queryType: plannedQuery.type })));
  }

  const existingUrls = new Set(evidenceRoom.evidences.map((evidence) => normalizeUrl(evidence.url)));
  const nextRaw = [
    ...evidenceRoom.evidences.map((evidence) => ({ ...evidence, existing: true })),
    ...rawEvidences.filter((result) => !existingUrls.has(normalizeUrl(result.url))),
  ];

  const rebuilt = buildEvidenceRoomFromRaw({ claim, rawEvidences: nextRaw, queryLog, maxEvidence: options.maxEvidence || 12 });
  const oldKeys = new Set(evidenceRoom.evidences.map((evidence) => evidence.url || evidence.id));
  await emitRoomEvidence(options.eventSink, claim.id, rebuilt, 'follow_up_search', oldKeys);
  return { ...rebuilt, newEvidenceCount: rebuilt.evidences.length - evidenceRoom.evidences.length };
}

export function buildEvidenceRoomFromRaw({ claim, rawEvidences, queryLog, maxEvidence = 12 }) {
  const prepared = rawEvidences
    .filter((result) => result.url)
    .map((result) => {
      if (result.id && result.hash && result.existing) return result;
      const domain = result.domain || getDomain(result.url);
      const authorityMedia = authorityMediaEvidenceMetadata(domain || result.url);
      const sourceType = authorityMedia ? (authorityMedia.sourceKind === 'knowledge' ? 'authority_knowledge' : 'authority_media') : inferSourceType(domain || result.url);
      const knowledgeDomainMatch = authorityMedia?.sourceKind === 'knowledge'
        ? ['stable_fact', 'scientific_fact'].includes(claim.claimMode) && authorityMedia.knowledgeDomains.includes(claim.knowledgeDomain)
        : undefined;
      const isListingPage = detectListingPage(result.url);
      const base = {
        title: result.title || result.url,
        url: result.url,
        domain,
        snippet: result.snippet || result.content || '',
        sourceType,
        authorityMedia,
        knowledgeDomainMatch,
        reputationTier: authorityMedia?.credibilityTier,
        isListingPage,
        publishedAt: result.publishedAt,
        retrievedAt: result.retrievedAt || new Date().toISOString(),
        searchScore: scaleAuthoritySearchScore(result.score, authorityMedia?.searchPriorityWeight),
        queryId: result.queryId,
        queryType: result.queryType,
        extractedClaims: result.extractedClaims || [],
      };
      return { ...result, ...base, ...evaluateEvidenceRelevance(claim, base) };
    });

  const rejected = prepared.filter((item) => item.relevanceGate === 'reject');
  const quarantined = prepared.filter((item) => item.relevanceGate === 'low_relevance');
  const eligible = prepared.filter((item) => item.relevanceGate === 'pass');
  const queryStats = summarizeGateByQuery(prepared);
  const enrichedQueryLog = queryLog.map((entry) => ({
    ...entry,
    rejectedCount: queryStats.get(entry.queryId)?.reject || entry.rejectedCount || 0,
    lowRelevanceCount: queryStats.get(entry.queryId)?.low_relevance || entry.lowRelevanceCount || 0,
  }));

  const clustered = clusterRawEvidence(eligible).slice(0, maxEvidence);
  const finalIdByRepresentative = new Map();
  clustered.forEach((result, index) => {
    if (result.representativeKey && !result.duplicateOfKey) finalIdByRepresentative.set(result.representativeKey, createSequenceId('ev', index));
  });
  const evidences = clustered.map((result, index) => {
    if (result.id && result.hash && result.existing) return result;

    const base = {
      id: createSequenceId('ev', index),
      claimId: claim.id,
      title: result.title || result.url,
      url: result.url,
      domain: result.domain || getDomain(result.url),
      snippet: result.snippet || result.content || '',
      sourceType: result.sourceType || inferSourceType(result.domain || result.url),
      authorityMedia: result.authorityMedia,
      knowledgeDomainMatch: result.knowledgeDomainMatch,
      reputationTier: result.reputationTier,
      searchLane: result.searchLane || 'open_web',
      isListingPage: Boolean(result.isListingPage),
      publishedAt: result.publishedAt,
      retrievedAt: result.retrievedAt || new Date().toISOString(),
      searchScore: result.searchScore ?? result.score,
      queryId: result.queryId,
      queryType: result.queryType,
      extractedClaims: result.extractedClaims || [],
      relevanceScore: result.relevanceScore ?? 0,
      relevanceGate: result.relevanceGate || 'low_relevance',
      relevanceSignals: result.relevanceSignals || {},
      clusterId: result.clusterId,
      duplicateOf: result.duplicateOfKey ? finalIdByRepresentative.get(result.duplicateOfKey) : result.duplicateOf,
    };
    const relationAnalysis = analyzeEvidenceRelation(claim, base);
    const withRelation = { ...base, ...relationAnalysis };
    const withQuality = enrichEvidenceQuality(withRelation);
    const withExtraction = addSnippetExtraction(withQuality);
    return { ...withExtraction, hash: hashObject(withExtraction) };
  });

  const supportingEvidence = evidences.filter((evidence) => evidence.relation === 'supports');
  const refutingEvidence = evidences.filter((evidence) => evidence.relation === 'refutes');
  const contextEvidence = evidences.filter((evidence) => !['supports', 'refutes'].includes(evidence.relation));
  const strongSupportObligations = buildStrongSupportObligations(claim, supportingEvidence);
  const roomWithoutHash = {
    id: `room_${claim.id}`,
    claimId: claim.id,
    queryLog: enrichedQueryLog,
    rejectedEvidenceCount: rejected.length,
    lowRelevanceEvidenceCount: quarantined.length,
    rejectedEvidence: rejected,
    quarantinedEvidence: quarantined,
    supportingEvidence,
    refutingEvidence,
    contextEvidence,
    strongSupportObligations,
    evidences,
    evidenceQualityProfile: buildEvidenceQualityProfile(evidences),
  };

  return { ...roomWithoutHash, roomHash: hashObject(roomWithoutHash) };
}

export function inferSourceType(domainOrUrl = '') {
  const authoritySource = authorityMediaEvidenceMetadata(domainOrUrl);
  if (authoritySource) return authoritySource.sourceKind === 'knowledge' ? 'authority_knowledge' : 'authority_media';
  const value = domainOrUrl.toLowerCase();
  const domain = value.replace(/^https?:\/\//, '').split('/')[0].replace(/^www\./, '');
  if (matchesDomainList(domain, SOURCE_REPUTATION.low_quality)) return 'low_quality';
  if (matchesDomainList(domain, SOURCE_REPUTATION.onchain)) return 'onchain';
  if (matchesDomainList(domain, SOURCE_REPUTATION.security)) return 'security';
  if (matchesDomainList(domain, SOURCE_REPUTATION.fact_check)) return 'fact_check';
  if (matchesDomainList(domain, SOURCE_REPUTATION.official)) return 'official';
  if (/etherscan|arbiscan|polygonscan|bscscan|solscan|tronscan|dune|flipside/.test(value)) return 'onchain';
  if (/certik|peckshield|slowmist|blocksec|chainalysis|elliptic|immunefi/.test(value)) return 'security';
  if (/snopes|factcheck|politifact|fullfact|fact-check|factcheck\.org/.test(value)) return 'fact_check';
  if (/\.gov|\.edu|official|court|sec\.|who\.int|un\.org/.test(value)) return 'official';
  if (/news|reuters|apnews|bbc|cnn|nytimes|guardian|media|coindesk|cointelegraph|theblock/.test(value)) return 'media';
  if (/twitter|x\.com|telegram|reddit|discord|facebook/.test(value)) return 'social';
  if (/blog|medium|substack/.test(value)) return 'blog';
  return 'unknown';
}

function clusterRawEvidence(items) {
  const exactUrls = new Set();
  const exactTitles = new Set();
  const representatives = [];
  const output = [];

  for (const item of items) {
    const urlKey = normalizeUrl(item.url);
    const titleKey = normalizeTitle(item.title || '');
    if (!urlKey || exactUrls.has(urlKey)) continue;
    if (titleKey && exactTitles.has(titleKey)) continue;

    exactUrls.add(urlKey);
    if (titleKey) exactTitles.add(titleKey);

    const duplicateOf = findSemanticDuplicate(item, representatives);
    if (duplicateOf) {
      output.push({ ...item, clusterId: duplicateOf.clusterId, representativeKey: duplicateOf.representativeKey, duplicateOfKey: duplicateOf.representativeKey });
      continue;
    }

    const clusterId = `cluster_${String(representatives.length + 1).padStart(3, '0')}`;
    const representativeKey = `rep_${String(representatives.length + 1).padStart(3, '0')}`;
    const rep = { ...item, representativeKey, clusterId };
    representatives.push(rep);
    output.push({ ...item, representativeKey, clusterId });
  }

  return output.sort((left, right) => (right.searchScore ?? right.score ?? 0) - (left.searchScore ?? left.score ?? 0));
}

function findSemanticDuplicate(item, representatives) {
  for (const rep of representatives) {
    const titleSimilarity = ngramJaccard(item.title || '', rep.title || '', 3);
    const snippetSimilarity = ngramJaccard(item.snippet || item.content || '', rep.snippet || rep.content || '', 3);
    if (titleSimilarity >= 0.8 || snippetSimilarity >= 0.85) return rep;
  }
  return null;
}

function summarizeGateByQuery(items) {
  const map = new Map();
  for (const item of items) {
    if (!item.queryId) continue;
    if (!map.has(item.queryId)) map.set(item.queryId, { reject: 0, low_relevance: 0, pass: 0 });
    map.get(item.queryId)[item.relevanceGate] = (map.get(item.queryId)[item.relevanceGate] || 0) + 1;
  }
  return map;
}

function detectListingPage(url) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/$/, '') || '/';
    if (path === '/' || path === '/home') return true;
    if (/\.xml$/i.test(path) || /\/primary_source\/gutenberg\//i.test(path)) return true;
    return (SOURCE_REPUTATION.listing_page_patterns || []).some((pattern) => new RegExp(pattern).test(path));
  } catch {
    return false;
  }
}

function matchesDomainList(domain, list = []) {
  return list.some((entry) => domain === entry || domain.endsWith(`.${entry}`) || domain.includes(entry));
}

function ngramJaccard(left, right, size = 3) {
  const leftTokens = tokenize(left).join(' ');
  const rightTokens = tokenize(right).join(' ');
  const leftGrams = ngrams(leftTokens, size);
  const rightGrams = ngrams(rightTokens, size);
  if (leftGrams.size === 0 || rightGrams.size === 0) return 0;
  let intersection = 0;
  for (const gram of leftGrams) if (rightGrams.has(gram)) intersection += 1;
  return intersection / (leftGrams.size + rightGrams.size - intersection);
}

function ngrams(value, size) {
  const normalized = String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const grams = new Set();
  if (normalized.length < size) {
    if (normalized) grams.add(normalized);
    return grams;
  }
  for (let index = 0; index <= normalized.length - size; index += 1) grams.add(normalized.slice(index, index + size));
  return grams;
}

function normalizeUrl(url) {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^utm_|^fbclid$|^gclid$|^mc_/.test(key)) parsed.searchParams.delete(key);
    }
    parsed.hostname = parsed.hostname.replace(/^www\./, '').replace(/^m\./, '').replace(/^amp\./, '');
    parsed.pathname = parsed.pathname.replace(/\/amp\/?$/, '').replace(/\/$/, '');
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return String(url || '').replace(/\/$/, '');
  }
}

function normalizeTitle(title) {
  return String(title).toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 120);
}

function addSnippetExtraction(evidence) {
  const normalized = String(evidence.snippet || '').replace(/\s+/g, ' ').trim();
  const excerpt = normalized ? {
    id: `${evidence.id || 'ev'}_ex_001`,
    evidenceId: evidence.id,
    text: normalized.slice(0, 900),
    excerptHash: sha256(normalized.slice(0, 900)),
  } : null;
  return {
    ...evidence,
    extraction: {
      status: normalized ? 'snippet_only' : 'not_attempted',
      extractor: 'search_snippet',
      retrievedAt: evidence.retrievedAt,
      normalizedTextLength: normalized.length,
      contentHash: normalized ? sha256(normalized) : undefined,
      note: 'Search snippet retained as auditable excerpt; full-page extraction is intentionally optional for local demo stability.',
    },
    excerpts: excerpt ? [excerpt] : [],
    contentHash: normalized ? sha256(normalized) : undefined,
  };
}

async function emitRoomEvidence(eventSink, claimId, room, stage, existingKeys = new Set()) {
  if (!eventSink) return;
  for (const evidence of room.evidences || []) {
    if (existingKeys.has(evidence.url || evidence.id)) continue;
    await eventSink.emit({ type: 'evidence.added', stage, claimId, payload: { evidence } });
  }
  if (room.rejectedEvidenceCount > 0) {
    await eventSink.emit({ type: 'evidence.rejected', stage, claimId, payload: { rejectedCount: room.rejectedEvidenceCount, reason: 'relevance_gate' } });
  }
}

function scaleAuthoritySearchScore(score, priorityWeight) {
  const numeric = Number(score);
  if (!Number.isFinite(numeric)) return score;
  return Math.min(1, numeric * Number(priorityWeight || 1));
}

function pushWarningOnce(warnings, warning) {
  if (Array.isArray(warnings) && warning && !warnings.includes(warning)) warnings.push(warning);
}

function readSourceReputation() {
  try {
    return JSON.parse(readFileSync(join(__dirname, '..', 'config', 'sourceReputation.json'), 'utf8'));
  } catch {
    return { official: [], security: [], onchain: [], fact_check: [], low_quality: [], listing_page_patterns: [] };
  }
}
