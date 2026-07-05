import { hashObject } from '../audit/hash.js';
import { createSequenceId } from '../utils/ids.js';
import { getDomain } from '../utils/domain.js';
import { buildQueriesForClaim } from './searchProvider.js';

export async function buildEvidenceRoom(claim, input, searchProvider, warnings) {
  const queryLog = [];
  const seenUrls = new Set();
  const rawEvidences = [];
  const queries = buildQueriesForClaim(claim, input);

  for (const query of queries) {
    const searchedAt = new Date().toISOString();
    const results = await searchProvider.search(query, { maxResults: 5 });
    queryLog.push({ query, searchedAt, resultCount: results.length });
    for (const result of results) {
      if (!result.url || seenUrls.has(result.url)) continue;
      seenUrls.add(result.url);
      rawEvidences.push(result);
    }
  }

  if (rawEvidences.length === 0) warnings.push(`No evidence found for ${claim.id}.`);

  const evidences = rawEvidences.slice(0, 8).map((result, index) => {
    const base = {
      id: createSequenceId('ev', index),
      claimId: claim.id,
      title: result.title || result.url,
      url: result.url,
      domain: result.domain || getDomain(result.url),
      snippet: result.snippet || '',
      relation: 'unknown',
      sourceType: inferSourceType(result.domain || result.url),
      publishedAt: result.publishedAt,
      retrievedAt: result.retrievedAt || new Date().toISOString(),
    };
    return { ...base, hash: hashObject(base) };
  });

  const roomWithoutHash = {
    id: `room_${claim.id}`,
    claimId: claim.id,
    queryLog,
    evidences,
  };

  return { ...roomWithoutHash, roomHash: hashObject(roomWithoutHash) };
}

export function inferSourceType(domainOrUrl = '') {
  const value = domainOrUrl.toLowerCase();
  if (/\.gov|\.edu|official|court|sec\.|who\.int|un\.org/.test(value)) return 'official';
  if (/news|reuters|apnews|bbc|cnn|nytimes|guardian|media/.test(value)) return 'media';
  if (/twitter|x\.com|telegram|reddit|discord|facebook/.test(value)) return 'social';
  if (/blog|medium|substack/.test(value)) return 'blog';
  return 'unknown';
}
