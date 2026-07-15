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
import { tokenize } from './relevanceGate.js';
import { buildStrongSupportObligations } from './supportObligations.js';
import { screenEvidenceCandidates } from './informationFilter.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SOURCE_REPUTATION = readSourceReputation();

export async function buildEvidenceRoom(claim, input, searchProvider, warnings, queryPlan, options = {}) {
  const highTrustPlans = buildAuthoritySearchPlans(claim);
  const highTrustSearch = await executeSearchPlans(claim, highTrustPlans, searchProvider, warnings, options, 'evidence_room');
  const highTrustCandidates = assignCandidateIds(highTrustSearch.rawEvidences, 'candidate_high_trust');
  const highTrustScreening = await screenEvidenceCandidates({
    claim,
    candidates: highTrustCandidates,
    limit: 6,
    modelProvider: options.modelProvider,
    traces: options.traces,
    warnings,
    stage: 'information_screening',
    screeningType: claim.claimType === 'factual' ? 'high_trust_factual' : 'high_trust_news',
  });

  const plannedOpenWeb = queryPlan?.queries?.length
    ? queryPlan.queries.slice(0, 1)
    : buildQueriesForClaim(claim, input).slice(0, 1).map((query, index) => ({
      id: createSequenceId('q_open_web', index), query, type: 'open_web', generatedFrom: 'initial_information_collection',
      searchLane: 'open_web', maxResults: 10, selectionLimit: 2,
    }));
  const openWebSearch = await executeSearchPlans(claim, plannedOpenWeb, searchProvider, warnings, options, 'evidence_room');
  const openWebCandidates = assignCandidateIds(openWebSearch.rawEvidences, 'candidate_open_web');
  const openWebScreening = await screenEvidenceCandidates({
    claim,
    candidates: openWebCandidates,
    limit: 2,
    modelProvider: options.modelProvider,
    traces: options.traces,
    warnings,
    stage: 'information_screening',
    screeningType: 'initial_open_web',
  });

  const queryLog = applyScreeningCounts(
    [...highTrustSearch.queryLog, ...openWebSearch.queryLog],
    [...highTrustScreening.selected, ...openWebScreening.selected],
    [...highTrustScreening.rejected, ...openWebScreening.rejected],
  );
  const room = buildEvidenceRoomFromRaw({
    claim,
    rawEvidences: [...highTrustScreening.selected, ...openWebScreening.selected],
    queryLog,
    rejectedEvidence: [...highTrustScreening.rejected, ...openWebScreening.rejected],
    screeningLog: [highTrustScreening.screening, openWebScreening.screening],
    maxEvidence: options.maxEvidence || 12,
  });
  await emitRoomEvidence(options.eventSink, claim.id, room, 'evidence_room');
  return room;
}

export async function appendEvidenceFromQueries(evidenceRoom, claim, followUpPlan, searchProvider, options = {}) {
  const queryLog = [...(evidenceRoom.queryLog || [])];
  const selected = [];
  const rejected = [...(evidenceRoom.rejectedEvidence || [])];
  const screeningLog = [...(evidenceRoom.screeningLog || [])];

  for (const plannedQuery of (followUpPlan.queries || []).slice(0, followUpPlan.maxSearchCalls || 1)) {
    const search = await executeSearchPlans(claim, [{ ...plannedQuery, maxResults: 5, searchLane: 'follow_up' }], searchProvider, options.warnings || [], options, 'follow_up_search', {
      challengeId: followUpPlan.challengeId,
      queryReason: followUpPlan.queryReason,
      hypothesis: followUpPlan.hypothesis,
      expectedEvidence: followUpPlan.expectedEvidence,
    });
    const candidates = assignCandidateIds(search.rawEvidences, `candidate_follow_up_${sanitizeId(plannedQuery.id)}`);
    const screening = await screenEvidenceCandidates({
      claim,
      candidates,
      limit: 1,
      modelProvider: options.modelProvider,
      traces: options.traces,
      warnings: options.warnings || [],
      stage: 'follow_up_information_screening',
      screeningType: 'follow_up_hypothesis',
      hypothesis: followUpPlan.hypothesis,
      queryReason: followUpPlan.queryReason,
      expectedEvidence: followUpPlan.expectedEvidence,
    });
    queryLog.push(...applyScreeningCounts(search.queryLog, screening.selected, screening.rejected));
    selected.push(...screening.selected);
    rejected.push(...screening.rejected);
    screeningLog.push(screening.screening);
  }

  const existingUrls = new Set((evidenceRoom.evidences || []).map((evidence) => normalizeUrl(evidence.url)));
  const nextRaw = [
    ...(evidenceRoom.evidences || []).map((evidence) => ({ ...evidence, existing: true })),
    ...selected.filter((result) => !existingUrls.has(normalizeUrl(result.url))),
  ];
  const rebuilt = buildEvidenceRoomFromRaw({
    claim,
    rawEvidences: nextRaw,
    queryLog,
    rejectedEvidence: rejected,
    screeningLog,
    maxEvidence: options.maxEvidence || 12,
  });
  const oldUrls = new Set((evidenceRoom.evidences || []).map((evidence) => normalizeUrl(evidence.url)));
  const newEvidence = rebuilt.evidences.filter((evidence) => !oldUrls.has(normalizeUrl(evidence.url)));
  await emitRoomEvidence(options.eventSink, claim.id, rebuilt, 'follow_up_search', new Set((evidenceRoom.evidences || []).map((evidence) => evidence.url || evidence.id)));
  return { ...rebuilt, newEvidenceCount: newEvidence.length };
}

export function buildEvidenceRoomFromRaw({ claim, rawEvidences = [], queryLog = [], rejectedEvidence = [], screeningLog = [], maxEvidence = 12 }) {
  const nonDirect = [];
  const prepared = rawEvidences
    .filter((result) => result.url)
    .map((result) => prepareEvidenceCandidate(claim, result))
    .filter((result) => {
      if (['supports', 'refutes'].includes(result.relation)) return true;
      nonDirect.push({ ...result, rejectionReason: result.rejectionReason || 'Candidate does not directly support or refute the Claim.', relevanceGate: 'model_rejected' });
      return false;
    });

  const clustered = clusterRawEvidence(prepared).slice(0, maxEvidence);
  const assigned = assignEvidenceIds(clustered);
  const representativeIds = new Map(assigned
    .filter((item) => item.representativeKey && !item.duplicateOfKey)
    .map((item) => [item.representativeKey, item.id]));
  const evidences = assigned.map((result) => materializeEvidence(claim, result, representativeIds));

  const supportingEvidence = evidences.filter((evidence) => evidence.relation === 'supports');
  const refutingEvidence = evidences.filter((evidence) => evidence.relation === 'refutes');
  const strongSupportObligations = buildStrongSupportObligations(claim, supportingEvidence);
  const allRejected = dedupeRejected([...rejectedEvidence, ...nonDirect]);
  const roomWithoutHash = {
    id: `room_${claim.id}`,
    claimId: claim.id,
    admissionPolicy: 'model_information_screening_v1',
    queryLog,
    screeningLog,
    rejectedEvidenceCount: allRejected.length,
    lowRelevanceEvidenceCount: 0,
    rejectedEvidence: allRejected,
    quarantinedEvidence: [],
    supportingEvidence,
    refutingEvidence,
    contextEvidence: [],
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

async function executeSearchPlans(claim, plans, searchProvider, warnings, options, stage, context = {}) {
  const rawEvidences = [];
  const queryLog = [];
  for (const plannedQuery of plans) {
    const searchOptions = {
      maxResults: plannedQuery.maxResults || 10,
      queryType: plannedQuery.type,
      topic: plannedQuery.topic,
      searchDepth: plannedQuery.searchLane === 'high_trust' ? 'advanced' : undefined,
      chunksPerSource: plannedQuery.searchLane === 'high_trust' ? 3 : undefined,
      includeDomains: plannedQuery.includeDomains,
    };
    const searchedAt = new Date().toISOString();
    await options.eventSink?.emit({ type: 'search.started', stage, claimId: claim.id, payload: {
      queryId: plannedQuery.id, query: plannedQuery.query, queryType: plannedQuery.type, queryLanguage: plannedQuery.language,
      searchLane: plannedQuery.searchLane || 'open_web', includeDomainCount: searchOptions.includeDomains?.length || 0,
      queryReason: context.queryReason,
    } });
    const providerResponse = normalizeSearchResponse(await searchProvider.search(plannedQuery.query, searchOptions));
    const domainFilter = enforceIncludedDomains(providerResponse.results, searchOptions.includeDomains);
    const searchResponse = {
      ...providerResponse,
      results: domainFilter.results,
      resultCount: domainFilter.results.length,
      status: providerResponse.status === 'failed' ? 'failed' : domainFilter.results.length ? 'ok' : 'empty',
    };
    await options.eventSink?.emit({ type: searchResponse.status === 'failed' ? 'search.failed' : 'search.completed', stage, claimId: claim.id, payload: {
      queryId: plannedQuery.id, query: plannedQuery.query, provider: searchResponse.provider, status: searchResponse.status,
      resultCount: searchResponse.results.length, providerResultCount: providerResponse.results.length, domainRejectedCount: domainFilter.rejected.length,
      latencyMs: searchResponse.latencyMs, errorType: searchResponse.errorType,
      errorMessage: searchResponse.errorMessage, searchLane: plannedQuery.searchLane || 'open_web',
    } });
    queryLog.push({
      queryId: plannedQuery.id,
      query: plannedQuery.query,
      type: plannedQuery.type,
      generatedFrom: plannedQuery.generatedFrom,
      searchLane: plannedQuery.searchLane || 'open_web',
      trustTier: plannedQuery.trustTier || 'open_web',
      includeDomains: searchOptions.includeDomains,
      language: plannedQuery.language,
      searchedAt,
      provider: searchResponse.provider,
      status: searchResponse.status,
      resultCount: searchResponse.results.length,
      providerResultCount: providerResponse.results.length,
      domainRejectedCount: domainFilter.rejected.length,
      errorType: searchResponse.errorType,
      errorMessage: searchResponse.errorMessage,
      latencyMs: searchResponse.latencyMs,
      attempts: searchResponse.attempts,
      rejectedCount: 0,
      selectedCount: 0,
      queryReason: context.queryReason || plannedQuery.queryReason || null,
      hypothesis: context.hypothesis || plannedQuery.hypothesis || null,
      expectedEvidence: context.expectedEvidence || plannedQuery.expectedEvidence || null,
      challengeId: context.challengeId || null,
    });
    if (searchResponse.status === 'failed') pushWarningOnce(warnings, `Search failed for ${plannedQuery.id}: ${searchResponse.errorType || 'unknown'} ${searchResponse.errorMessage || ''}`.trim());
    rawEvidences.push(...searchResponse.results.map((result) => ({
      ...result,
      queryId: plannedQuery.id,
      queryType: plannedQuery.type,
      searchLane: plannedQuery.searchLane || 'open_web',
      trustTier: plannedQuery.trustTier || 'open_web',
      sourceWeight: plannedQuery.sourceWeight ?? null,
    })));
  }
  return { rawEvidences, queryLog };
}

function enforceIncludedDomains(results, includedDomains) {
  if (!includedDomains?.length) return { results, rejected: [] };
  const allowed = includedDomains.map(normalizeDomain).filter(Boolean);
  const accepted = [];
  const rejected = [];
  for (const result of results) {
    const domain = normalizeDomain(getDomain(result.url));
    if (allowed.some((candidate) => domain === candidate || domain.endsWith(`.${candidate}`))) accepted.push(result);
    else rejected.push(result);
  }
  return { results: accepted, rejected };
}

function normalizeDomain(value) {
  return String(value || '').toLowerCase().replace(/^https?:\/\//, '').split('/')[0].split(':')[0].replace(/^www\./, '');
}

function prepareEvidenceCandidate(claim, result) {
  if (result.id && result.hash && result.existing) return result;
  const urlDomain = getDomain(result.url);
  const domain = urlDomain === 'unknown' ? normalizeDomain(result.domain) || 'unknown' : urlDomain;
  const authorityMedia = authorityMediaEvidenceMetadata(urlDomain === 'unknown' ? '' : urlDomain);
  const sourceType = authorityMedia ? (authorityMedia.sourceKind === 'knowledge' ? 'authority_knowledge' : 'authority_media') : inferSourceType(domain || result.url);
  const base = {
    ...result,
    title: result.title || result.url,
    url: result.url,
    domain,
    snippet: result.snippet || result.content || '',
    sourceType,
    authorityMedia,
    knowledgeDomainMatch: authorityMedia?.sourceKind === 'knowledge' ? claim.claimType === 'factual' : undefined,
    reputationTier: authorityMedia?.credibilityTier,
    isListingPage: detectListingPage(result.url),
    publishedAt: result.publishedAt,
    retrievedAt: result.retrievedAt || new Date().toISOString(),
    searchScore: result.searchScore ?? result.score,
    extractedClaims: result.extractedClaims || [],
    trustTier: authorityMedia ? 'high_trust' : result.trustTier || 'open_web',
    sourceWeight: authorityMedia ? 1 : result.sourceWeight ?? null,
    relevanceScore: result.relevanceScore ?? result.relationScore ?? 0.8,
    relevanceGate: result.relevanceGate || 'model_selected',
    relevanceSignals: result.relevanceSignals || { modelSelected: true },
  };
  if (['supports', 'refutes'].includes(result.relation)) return base;
  const fallbackAnalysis = analyzeEvidenceRelation(claim, { ...base, relevanceGate: undefined });
  return { ...base, ...fallbackAnalysis, relevanceGate: fallbackAnalysis.relation === 'supports' || fallbackAnalysis.relation === 'refutes' ? 'legacy_relation_fallback' : 'model_rejected' };
}

function assignCandidateIds(items, prefix) {
  return items.map((item, index) => ({ ...item, candidateId: `${prefix}_${String(index + 1).padStart(3, '0')}` }));
}

function applyScreeningCounts(queryLog, selected, rejected) {
  return queryLog.map((entry) => ({
    ...entry,
    selectedCount: selected.filter((item) => item.queryId === entry.queryId).length,
    rejectedCount: rejected.filter((item) => item.queryId === entry.queryId).length,
  }));
}

function assignEvidenceIds(items) {
  const used = new Set(items.filter((item) => item.existing && item.id).map((item) => item.id));
  let index = 0;
  return items.map((item) => {
    if (item.existing && item.id) return item;
    let id;
    do {
      id = createSequenceId('ev', index);
      index += 1;
    } while (used.has(id));
    used.add(id);
    return { ...item, id };
  });
}

function materializeEvidence(claim, result, representativeIds) {
  if (result.existing && result.id && result.hash) return result;
  const base = {
    id: result.id,
    candidateId: result.candidateId,
    claimId: claim.id,
    title: result.title || result.url,
    url: result.url,
    domain: result.domain || getDomain(result.url),
    snippet: result.snippet || result.content || '',
    sourceType: result.sourceType || inferSourceType(result.domain || result.url),
    authorityMedia: result.authorityMedia,
    knowledgeDomainMatch: result.knowledgeDomainMatch,
    reputationTier: result.reputationTier,
    trustTier: result.trustTier || 'open_web',
    sourceWeight: result.sourceWeight ?? null,
    searchLane: result.searchLane || 'open_web',
    isListingPage: Boolean(result.isListingPage),
    publishedAt: result.publishedAt,
    retrievedAt: result.retrievedAt || new Date().toISOString(),
    searchScore: result.searchScore ?? result.score,
    queryId: result.queryId,
    queryType: result.queryType,
    extractedClaims: result.extractedClaims || [],
    relevanceScore: result.relevanceScore ?? 0.8,
    relevanceGate: result.relevanceGate || 'model_selected',
    relevanceSignals: result.relevanceSignals || { modelSelected: true },
    relation: result.relation,
    relationScore: result.relationScore ?? 0.8,
    relationRationale: result.selectionReason || result.relationRationale || 'Classified by information screening model.',
    selectionReason: result.selectionReason,
    screeningType: result.screeningType,
    clusterId: result.clusterId,
    duplicateOf: result.duplicateOfKey ? representativeIds.get(result.representativeKey) : result.duplicateOf,
  };
  const withQuality = enrichEvidenceQuality(base);
  const withExtraction = addSnippetExtraction(withQuality);
  return { ...withExtraction, hash: hashObject(withExtraction) };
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
    const representative = { ...item, representativeKey, clusterId };
    representatives.push(representative);
    output.push(representative);
  }
  return output.sort((left, right) => (right.searchScore ?? right.score ?? 0) - (left.searchScore ?? left.score ?? 0));
}

function findSemanticDuplicate(item, representatives) {
  for (const representative of representatives) {
    const titleSimilarity = ngramJaccard(item.title || '', representative.title || '', 3);
    const snippetSimilarity = ngramJaccard(item.snippet || item.content || '', representative.snippet || representative.content || '', 3);
    if (titleSimilarity >= 0.8 || snippetSimilarity >= 0.85) return representative;
  }
  return null;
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
    for (const key of [...parsed.searchParams.keys()]) if (/^utm_|^fbclid$|^gclid$|^mc_/.test(key)) parsed.searchParams.delete(key);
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
    id: `${evidence.id || 'ev'}_ex_001`, evidenceId: evidence.id, text: normalized.slice(0, 900), excerptHash: sha256(normalized.slice(0, 900)),
  } : null;
  return {
    ...evidence,
    extraction: {
      status: normalized ? 'snippet_only' : 'not_attempted', extractor: 'search_snippet', retrievedAt: evidence.retrievedAt,
      normalizedTextLength: normalized.length, contentHash: normalized ? sha256(normalized) : undefined,
      note: 'Search title and snippet retained as the auditable input used by information screening.',
    },
    excerpts: excerpt ? [excerpt] : [],
    contentHash: normalized ? sha256(normalized) : undefined,
  };
}

function dedupeRejected(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = `${item.candidateId || ''}:${normalizeUrl(item.url)}:${item.rejectionReason || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function emitRoomEvidence(eventSink, claimId, room, stage, existingKeys = new Set()) {
  if (!eventSink) return;
  for (const evidence of room.evidences || []) {
    if (existingKeys.has(evidence.url || evidence.id)) continue;
    await eventSink.emit({ type: 'evidence.added', stage, claimId, payload: { evidence } });
  }
  if (room.rejectedEvidenceCount > 0) {
    await eventSink.emit({ type: 'evidence.rejected', stage, claimId, payload: { rejectedCount: room.rejectedEvidenceCount, reason: 'information_screening' } });
  }
}

function sanitizeId(value) {
  return String(value || 'query').replace(/[^a-z0-9_-]+/gi, '_');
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
