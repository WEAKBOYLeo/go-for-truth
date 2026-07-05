import { hashObject } from '../audit/hash.js';
import { createSequenceId } from '../utils/ids.js';
import { getDomain } from '../utils/domain.js';
import { analyzeEvidenceRelation } from './relation.js';
import { buildQueriesForClaim } from './searchProvider.js';
import { enrichEvidenceQuality, buildEvidenceQualityProfile } from './evidenceQuality.js';

export async function buildEvidenceRoom(claim, input, searchProvider, warnings, queryPlan) {
  const plannedQueries = queryPlan?.queries?.length
    ? queryPlan.queries
    : buildQueriesForClaim(claim, input).map((query, index) => ({ id: createSequenceId('q', index), query, type: 'direct', generatedFrom: 'legacy' }));

  const rawEvidences = [];
  const queryLog = [];
  for (const plannedQuery of plannedQueries) {
    const searchedAt = new Date().toISOString();
    const results = await searchProvider.search(plannedQuery.query, { maxResults: 5, queryType: plannedQuery.type });
    queryLog.push({
      queryId: plannedQuery.id,
      query: plannedQuery.query,
      type: plannedQuery.type,
      generatedFrom: plannedQuery.generatedFrom,
      searchedAt,
      resultCount: results.length,
    });
    rawEvidences.push(...results.map((result) => ({ ...result, queryId: plannedQuery.id, queryType: plannedQuery.type })));
  }

  return buildEvidenceRoomFromRaw({
    claim,
    rawEvidences,
    queryLog,
    maxEvidence: 12,
  });
}

export async function appendEvidenceFromQueries(evidenceRoom, claim, followUpPlan, searchProvider) {
  const rawEvidences = [];
  const queryLog = [...evidenceRoom.queryLog];
  for (const plannedQuery of followUpPlan.queries || []) {
    const searchedAt = new Date().toISOString();
    const results = await searchProvider.search(plannedQuery.query, { maxResults: 4, queryType: plannedQuery.type });
    queryLog.push({
      queryId: plannedQuery.id,
      query: plannedQuery.query,
      type: plannedQuery.type,
      generatedFrom: plannedQuery.generatedFrom,
      challengeId: followUpPlan.challengeId,
      searchedAt,
      resultCount: results.length,
    });
    rawEvidences.push(...results.map((result) => ({ ...result, queryId: plannedQuery.id, queryType: plannedQuery.type })));
  }

  const existingUrls = new Set(evidenceRoom.evidences.map((evidence) => normalizeUrl(evidence.url)));
  const nextRaw = [
    ...evidenceRoom.evidences.map((evidence) => ({ ...evidence, existing: true })),
    ...rawEvidences.filter((result) => !existingUrls.has(normalizeUrl(result.url))),
  ];

  const rebuilt = buildEvidenceRoomFromRaw({
    claim,
    rawEvidences: nextRaw,
    queryLog,
    maxEvidence: 12,
  });
  return {
    ...rebuilt,
    newEvidenceCount: rebuilt.evidences.length - evidenceRoom.evidences.length,
  };
}

export function buildEvidenceRoomFromRaw({ claim, rawEvidences, queryLog, maxEvidence = 12 }) {
  const deduped = dedupeRawEvidence(rawEvidences).slice(0, maxEvidence);
  const evidences = deduped.map((result, index) => {
    if (result.id && result.hash && result.existing) return result;

    const sourceType = inferSourceType(result.domain || result.url);
    const base = {
      id: createSequenceId('ev', index),
      claimId: claim.id,
      title: result.title || result.url,
      url: result.url,
      domain: result.domain || getDomain(result.url),
      snippet: result.snippet || result.content || '',
      sourceType,
      publishedAt: result.publishedAt,
      retrievedAt: result.retrievedAt || new Date().toISOString(),
      searchScore: result.score,
      queryId: result.queryId,
      queryType: result.queryType,
      extractedClaims: result.extractedClaims || [],
    };
    const relationAnalysis = analyzeEvidenceRelation(claim, base);
    const withRelation = { ...base, ...relationAnalysis };
    const withQuality = enrichEvidenceQuality(withRelation);
    return { ...withQuality, hash: hashObject(withQuality) };
  });

  const roomWithoutHash = {
    id: `room_${claim.id}`,
    claimId: claim.id,
    queryLog,
    evidences,
    evidenceQualityProfile: buildEvidenceQualityProfile(evidences),
  };

  return { ...roomWithoutHash, roomHash: hashObject(roomWithoutHash) };
}

export function inferSourceType(domainOrUrl = '') {
  const value = domainOrUrl.toLowerCase();
  if (/etherscan|arbiscan|polygonscan|bscscan|solscan|tronscan|dune|flipside/.test(value)) return 'onchain';
  if (/certik|peckshield|slowmist|blocksec|chainalysis|elliptic|immunefi/.test(value)) return 'security';
  if (/snopes|factcheck|politifact|fullfact|fact-check|factcheck\.org/.test(value)) return 'fact_check';
  if (/\.gov|\.edu|official|court|sec\.|who\.int|un\.org/.test(value)) return 'official';
  if (/news|reuters|apnews|bbc|cnn|nytimes|guardian|media|coindesk|cointelegraph|theblock/.test(value)) return 'media';
  if (/twitter|x\.com|telegram|reddit|discord|facebook/.test(value)) return 'social';
  if (/blog|medium|substack/.test(value)) return 'blog';
  return 'unknown';
}

function dedupeRawEvidence(items) {
  const seenUrls = new Set();
  const seenTitles = new Set();
  const unique = [];
  for (const item of items) {
    if (!item.url) continue;
    const urlKey = normalizeUrl(item.url);
    const titleKey = normalizeTitle(item.title || '');
    if (seenUrls.has(urlKey)) continue;
    if (titleKey && seenTitles.has(titleKey)) continue;
    seenUrls.add(urlKey);
    if (titleKey) seenTitles.add(titleKey);
    unique.push(item);
  }
  return unique;
}

function normalizeUrl(url) {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    parsed.searchParams.delete('utm_source');
    parsed.searchParams.delete('utm_medium');
    parsed.searchParams.delete('utm_campaign');
    parsed.searchParams.delete('utm_term');
    parsed.searchParams.delete('utm_content');
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return String(url || '').replace(/\/$/, '');
  }
}

function normalizeTitle(title) {
  return String(title).toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 120);
}
