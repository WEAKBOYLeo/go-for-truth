import { createHash } from 'node:crypto';

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const entries = Object.entries(value)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries.map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`).join(',')}}`;
}

export function sha256(input) {
  return createHash('sha256').update(String(input)).digest('hex');
}

export function hashObject(value) {
  return sha256(stableStringify(value));
}

export function buildAuditRecord(reportWithoutAudit, traces = []) {
  const claims = reportWithoutAudit.claims ?? [];
  return {
    claimHashes: claims.map((claimReport) => claimReport.claim.hash),
    eventEvidenceIndexHash: reportWithoutAudit.eventEvidenceIndex?.indexHash,
    contentHashes: (reportWithoutAudit.eventEvidenceIndex?.evidences || []).map((evidence) => evidence.extraction?.contentHash).filter(Boolean),
    excerptHashes: (reportWithoutAudit.eventEvidenceIndex?.evidences || []).flatMap((evidence) => (evidence.excerpts || []).map((excerpt) => excerpt.excerptHash)).filter(Boolean),
    claimEvidenceViewHashes: claims.map((claimReport) => claimReport.claimEvidenceView?.viewHash).filter(Boolean),
    evidenceHashes: claims.flatMap((claimReport) => claimReport.evidenceRoom.evidences.map((evidence) => evidence.hash)),
    evidenceRoomHashes: claims.map((claimReport) => claimReport.evidenceRoom.roomHash),
    challengeLedgerHashes: claims.map((claimReport) => claimReport.challengeLedger.ledgerHash),
    indictmentRoomHashes: [
      ...claims.map((claimReport) => claimReport.indictmentRoom?.roomHash).filter(Boolean),
      reportWithoutAudit.eventIndictmentRoom?.roomHash,
    ].filter(Boolean),
    reportHash: hashObject(reportWithoutAudit),
    gonkaRequestIds: traces.map((trace) => trace.requestId).filter(Boolean),
    modelTraces: traces,
  };
}
