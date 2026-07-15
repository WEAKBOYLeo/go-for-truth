import { hashObject, sha256 } from '../audit/hash.js';
import { buildEvidenceQualityProfile } from './evidenceQuality.js';
import { getDomain } from '../utils/domain.js';

export function buildEventEvidenceIndexFromClaimReports(claimReports = []) {
  const evidenceByKey = new Map();
  const claimLinks = [];
  const queryLog = [];

  for (const claimReport of claimReports) {
    const claimId = claimReport.claim?.id || claimReport.evidenceRoom?.claimId || 'unknown_claim';
    for (const entry of claimReport.evidenceRoom?.queryLog || []) {
      queryLog.push({ ...entry, claimId, eventQueryId: `${claimId}:${entry.queryId || queryLog.length + 1}` });
    }

    for (const evidence of claimReport.evidenceRoom?.evidences || []) {
      const key = canonicalEvidenceKey(evidence);
      if (!evidenceByKey.has(key)) {
        const eventId = `evg_${String(evidenceByKey.size + 1).padStart(3, '0')}`;
        const contentText = evidence.extraction?.contentSample || evidence.snippet || evidence.title || evidence.url || '';
        const excerpts = buildExcerpts(eventId, evidence);
        const extraction = normalizeExtraction(evidence, contentText);
        const document = {
          id: eventId,
          originalEvidenceIds: [evidence.id].filter(Boolean),
          canonicalUrl: evidence.url,
          originalUrls: [evidence.url].filter(Boolean),
          domain: evidence.domain || getDomain(evidence.url),
          title: evidence.title || evidence.url || 'Untitled evidence',
          sourceType: evidence.sourceType || 'unknown',
          sourceTier: evidence.sourceTier || 'unknown',
          reputationTier: evidence.reputationTier || 'standard',
          authorityMedia: evidence.authorityMedia,
          knowledgeDomainMatch: evidence.knowledgeDomainMatch,
          searchLane: evidence.searchLane || 'open_web',
          trustTier: evidence.trustTier || 'open_web',
          sourceWeight: evidence.sourceWeight ?? null,
          selectionReason: evidence.selectionReason,
          screeningType: evidence.screeningType,
          searchRefs: [],
          extraction,
          snippets: evidence.snippet ? [evidence.snippet] : [],
          excerpts,
          relation: evidence.relation,
          relationScore: evidence.relationScore,
          relevanceScore: evidence.relevanceScore,
          relevanceGate: evidence.relevanceGate,
          qualityScore: evidence.qualityScore,
          clusterId: namespaceClaimLocalId(claimId, evidence.clusterId),
          duplicateOf: namespaceClaimLocalId(claimId, evidence.duplicateOf),
        };
        evidenceByKey.set(key, { ...document, hash: hashObject(document) });
      } else {
        const existing = evidenceByKey.get(key);
        if (evidence.id && !existing.originalEvidenceIds.includes(evidence.id)) existing.originalEvidenceIds.push(evidence.id);
        if (evidence.url && !existing.originalUrls.includes(evidence.url)) existing.originalUrls.push(evidence.url);
        if (evidence.snippet && !existing.snippets.includes(evidence.snippet)) existing.snippets.push(evidence.snippet);
      }

      const eventEvidence = evidenceByKey.get(key);
      eventEvidence.searchRefs.push({
        claimId,
        queryId: evidence.queryId,
        queryType: evidence.queryType,
        foundAt: evidence.retrievedAt,
        searchScore: evidence.searchScore,
        searchLane: evidence.searchLane || 'open_web',
      });
      claimLinks.push({
        claimId,
        evidenceId: eventEvidence.id,
        originalEvidenceId: evidence.id,
        relation: evidence.relation || 'unknown',
        relevanceScore: evidence.relevanceScore ?? 0,
        relevanceGate: evidence.relevanceGate || 'unknown',
        relationRationale: evidence.relationRationale,
        citedExcerptIds: eventEvidence.excerpts.map((excerpt) => excerpt.id),
      });
    }
  }

  const evidences = [...evidenceByKey.values()].map((evidence) => ({ ...evidence, hash: hashObject({ ...evidence, hash: undefined }) }));
  const claims = claimReports.map((claimReport) => ({
    id: claimReport.claim?.id,
    text: claimReport.claim?.text,
    textZh: claimReport.claim?.textZh,
    textEn: claimReport.claim?.textEn,
    claimMode: claimReport.claim?.claimMode,
    knowledgeDomain: claimReport.claim?.knowledgeDomain,
    hash: claimReport.claim?.hash,
    evidenceViewHash: claimReport.evidenceRoom?.roomHash,
  }));
  const sourcePolicySummary = buildSourcePolicySummary(evidences);
  const qualityProfile = buildEvidenceQualityProfile(evidences.map((evidence) => ({
    ...evidence,
    url: evidence.canonicalUrl,
    snippet: evidence.snippets?.[0] || '',
  })));
  const indexWithoutHash = {
    id: `event_evidence_${claims.map((claim) => claim.id).filter(Boolean).join('_') || 'empty'}`,
    schemaVersion: 'event_evidence_v1',
    claims,
    evidences,
    claimLinks,
    queryLog,
    sourcePolicySummary,
    qualityProfile,
  };
  return { ...indexWithoutHash, indexHash: hashObject(indexWithoutHash) };
}

export function buildFinalAggregationEvidenceRoom(eventEvidenceIndex) {
  const evidences = (eventEvidenceIndex?.evidences || []).map((evidence) => ({
    id: evidence.id,
    title: evidence.title,
    url: evidence.canonicalUrl,
    domain: evidence.domain,
    sourceType: evidence.sourceType,
    sourceTier: evidence.sourceTier,
    reputationTier: evidence.reputationTier,
    authorityMedia: evidence.authorityMedia,
    knowledgeDomainMatch: evidence.knowledgeDomainMatch,
    searchLane: evidence.searchLane,
    trustTier: evidence.trustTier || 'open_web',
    sourceWeight: evidence.sourceWeight ?? null,
    selectionReason: evidence.selectionReason,
    screeningType: evidence.screeningType,
    snippet: evidence.excerpts?.[0]?.text || evidence.snippets?.[0] || '',
    relation: evidence.relation || 'context',
    relationScore: evidence.relationScore ?? 0,
    relevanceScore: evidence.relevanceScore ?? 0,
    relevanceGate: evidence.relevanceGate || 'unknown',
    qualityScore: evidence.qualityScore ?? 0,
    contentHash: evidence.extraction?.contentHash,
    excerptIds: evidence.excerpts?.map((excerpt) => excerpt.id) || [],
    claimLinks: (eventEvidenceIndex.claimLinks || []).filter((link) => link.evidenceId === evidence.id),
    hash: evidence.hash,
  }));
  const roomWithoutHash = {
    id: `${eventEvidenceIndex?.id || 'event_evidence'}_final_view`,
    claimId: 'event_level',
    eventEvidenceIndexHash: eventEvidenceIndex?.indexHash,
    queryLog: eventEvidenceIndex?.queryLog || [],
    evidences,
    rejectedEvidenceCount: 0,
    lowRelevanceEvidenceCount: evidences.filter((evidence) => evidence.relevanceGate === 'low_relevance').length,
    evidenceQualityProfile: eventEvidenceIndex?.qualityProfile || buildEvidenceQualityProfile(evidences),
  };
  return { ...roomWithoutHash, roomHash: hashObject(roomWithoutHash) };
}

export function buildClaimEvidenceViewFromRoom(claimReport, eventEvidenceIndex) {
  const claimId = claimReport.claim?.id || claimReport.evidenceRoom?.claimId;
  const links = (eventEvidenceIndex?.claimLinks || []).filter((link) => link.claimId === claimId);
  const viewWithoutHash = {
    id: `view_${claimId}`,
    eventEvidenceIndexId: eventEvidenceIndex?.id,
    eventEvidenceIndexHash: eventEvidenceIndex?.indexHash,
    claimId,
    evidenceIds: links.map((link) => link.evidenceId),
    originalEvidenceIds: links.map((link) => link.originalEvidenceId).filter(Boolean),
    queryLogRefs: (eventEvidenceIndex?.queryLog || []).filter((entry) => entry.claimId === claimId).map((entry) => entry.eventQueryId),
    rejectedEvidenceCount: claimReport.evidenceRoom?.rejectedEvidenceCount || 0,
    lowRelevanceEvidenceCount: claimReport.evidenceRoom?.lowRelevanceEvidenceCount || 0,
  };
  return { ...viewWithoutHash, viewHash: hashObject(viewWithoutHash) };
}

function buildExcerpts(eventId, evidence) {
  const text = String(evidence.extraction?.contentSample || evidence.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 900);
  if (!text) return [];
  const excerpt = {
    id: `${eventId}_ex_001`,
    evidenceId: eventId,
    text,
    excerptHash: sha256(text),
  };
  return [excerpt];
}

function normalizeExtraction(evidence, contentText) {
  if (evidence.extraction) return evidence.extraction;
  const normalized = String(contentText || '').replace(/\s+/g, ' ').trim();
  return {
    status: normalized ? 'snippet_only' : 'not_attempted',
    extractor: 'search_snippet',
    retrievedAt: evidence.retrievedAt,
    normalizedTextLength: normalized.length,
    contentHash: normalized ? sha256(normalized) : undefined,
    note: 'Search snippet used as auditable excerpt; full-page extraction can be enabled later for high-value sources.',
  };
}

function namespaceClaimLocalId(claimId, value) {
  return value ? `${claimId}:${value}` : undefined;
}

function canonicalEvidenceKey(evidence) {
  try {
    const parsed = new URL(evidence.url);
    parsed.hash = '';
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^utm_|^fbclid$|^gclid$|^mc_/.test(key)) parsed.searchParams.delete(key);
    }
    parsed.hostname = parsed.hostname.replace(/^www\./, '').replace(/^m\./, '').replace(/^amp\./, '');
    parsed.pathname = parsed.pathname.replace(/\/amp\/?$/, '').replace(/\/$/, '');
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return `${evidence.domain || ''}:${evidence.title || ''}:${evidence.snippet || ''}`;
  }
}

function buildSourcePolicySummary(evidences) {
  return {
    officialCount: evidences.filter((evidence) => evidence.sourceType === 'official').length,
    authorityMediaCount: evidences.filter((evidence) => evidence.sourceType === 'authority_media').length,
    authorityKnowledgeCount: evidences.filter((evidence) => evidence.sourceType === 'authority_knowledge').length,
    veryHighReputationCount: evidences.filter((evidence) => evidence.reputationTier === 'very_high').length,
    highTrustCount: evidences.filter((evidence) => evidence.trustTier === 'high_trust').length,
    openWebCount: evidences.filter((evidence) => evidence.trustTier !== 'high_trust').length,
    factCheckCount: evidences.filter((evidence) => evidence.sourceType === 'fact_check').length,
    onchainCount: evidences.filter((evidence) => evidence.sourceType === 'onchain').length,
    securityCount: evidences.filter((evidence) => evidence.sourceType === 'security').length,
    extractionFailureCount: evidences.filter((evidence) => evidence.extraction?.status === 'failed').length,
    snippetOnlyCount: evidences.filter((evidence) => evidence.extraction?.status === 'snippet_only').length,
  };
}
