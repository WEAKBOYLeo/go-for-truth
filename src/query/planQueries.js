import { createSequenceId } from '../utils/ids.js';

const CATEGORY_QUERY_TYPES = {
  event: ['direct', 'official', 'fact_check', 'contradiction'],
  number: ['direct', 'number_check', 'official', 'fact_check'],
  quote: ['direct', 'official', 'contradiction', 'entity_context'],
  causal: ['direct', 'entity_context', 'contradiction', 'fact_check'],
  identity: ['direct', 'official', 'entity_context', 'contradiction'],
  other: ['direct', 'official', 'fact_check', 'contradiction'],
};

export function planQueries(claim, input = {}, options = {}) {
  const category = claim.category || 'other';
  const queryTypes = CATEGORY_QUERY_TYPES[category] || CATEGORY_QUERY_TYPES.other;
  const entities = claim.entities?.length ? claim.entities : extractEntities(claim.text);
  const hints = claim.searchHints?.length ? claim.searchHints : [];
  const base = normalizeQuery(claim.text);
  const sourceDomain = input.sourceDomain;
  const budget = {
    initial: options.initialBudget || Math.min(6, Math.max(4, queryTypes.length + 1)),
    followUp: options.followUpBudget || 2,
  };

  const rawQueries = [];
  for (const type of queryTypes) {
    rawQueries.push(buildQueryByType({ claim, base, type, entities, sourceDomain }));
  }

  for (const hint of hints.slice(0, 2)) {
    rawQueries.push({
      query: normalizeQuery(`${base} ${hint}`),
      type: 'entity_context',
      expectedEvidenceType: 'context',
      generatedFrom: 'claim',
    });
  }

  const queries = uniqueQueries(rawQueries)
    .slice(0, budget.initial)
    .map((query, index) => ({
      id: createSequenceId('q', index),
      priority: index + 1,
      ...query,
    }));

  return {
    claimId: claim.id,
    queries,
    rationale: `Generated ${queries.length} claim-aware queries for a ${category} claim using direct, source, contradiction, and context search strategies.`,
    budget,
  };
}

export function planFollowUpQueries(claim, challenge, evidenceRoom, options = {}) {
  const maxQueries = options.maxQueries || 2;
  const base = normalizeQuery(claim.text);
  const missing = challenge.requiredEvidence?.[0] || challenge.missingEvidence?.[0] || '';
  const field = challenge.targetField || challenge.failureMode || 'source';
  const citedDomains = (challenge.citedEvidenceIds || [])
    .map((id) => evidenceRoom.evidences.find((evidence) => evidence.id === id)?.domain)
    .filter(Boolean);

  const rawQueries = [
    {
      query: normalizeQuery(`${base} ${missing}`),
      type: mapFieldToQueryType(field),
      expectedEvidenceType: mapFieldToEvidenceType(field),
      generatedFrom: 'challenge',
    },
    {
      query: normalizeQuery(`${base} contradiction OR denied OR clarified`),
      type: 'contradiction',
      expectedEvidenceType: 'refutation',
      generatedFrom: 'challenge',
    },
  ];

  if (citedDomains.length > 0) {
    rawQueries.push({
      query: normalizeQuery(`${base} -site:${citedDomains[0]}`),
      type: 'entity_context',
      expectedEvidenceType: 'independent_source',
      generatedFrom: 'challenge',
    });
  }

  const queries = uniqueQueries(rawQueries)
    .slice(0, maxQueries)
    .map((query, index) => ({
      id: `${challenge.id}_fq_${String(index + 1).padStart(2, '0')}`,
      priority: index + 1,
      ...query,
    }));

  return {
    challengeId: challenge.id,
    claimId: claim.id,
    queries,
    rationale: `Generated targeted follow-up queries for unresolved ${field} risk.`,
    expectedResolution: 'reduce_uncertainty',
  };
}

function buildQueryByType({ claim, base, type, entities, sourceDomain }) {
  const entity = entities[0] || '';
  const web3Context = detectWeb3Incident(base) ? 'hack exploit loss security incident post mortem' : '';
  const queryByType = {
    direct: base,
    official: `${base} official announcement statement ${sourceDomain || ''}`,
    fact_check: `${base} fact check verified false rumor`,
    contradiction: `${base} denied clarified debunked false no evidence`,
    time_check: `${base} date timeline when happened`,
    number_check: `${base} amount loss number ${claim.quantity || ''}`,
    entity_context: `${entity || base} background official profile ${web3Context}`,
  };

  return {
    query: normalizeQuery(queryByType[type] || base),
    type,
    expectedEvidenceType: expectedEvidenceType(type),
    generatedFrom: 'claim',
  };
}

function expectedEvidenceType(type) {
  if (type === 'official') return 'primary';
  if (type === 'fact_check' || type === 'contradiction') return 'refutation';
  if (type === 'number_check') return 'data';
  if (type === 'time_check') return 'timeline';
  return 'context';
}

function mapFieldToQueryType(field) {
  if (field === 'quantity' || field === 'number') return 'number_check';
  if (field === 'time') return 'time_check';
  if (field === 'source') return 'official';
  return 'contradiction';
}

function mapFieldToEvidenceType(field) {
  if (field === 'quantity' || field === 'number') return 'data';
  if (field === 'time') return 'timeline';
  if (field === 'source') return 'primary';
  return 'refutation';
}

function extractEntities(text) {
  const ascii = String(text).match(/[A-Z][A-Za-z0-9_-]{2,}/g) || [];
  const cjk = String(text).match(/[\p{Script=Han}A-Za-z0-9_-]*(项目|团队|公司|协议|机构|政府|交易所|基金|DAO)[\p{Script=Han}A-Za-z0-9_-]*/gu) || [];
  return [...new Set([...ascii, ...cjk])].slice(0, 5);
}

function detectWeb3Incident(text) {
  return /hack|exploit|attack|breach|rug|scam|airdrop|dao|protocol|chain|defi|黑客|攻击|被盗|漏洞|空投|跑路|合约|链上/i.test(text);
}

function uniqueQueries(queries) {
  const seen = new Set();
  const unique = [];
  for (const query of queries) {
    const key = query.query.toLowerCase();
    if (!query.query || seen.has(key)) continue;
    seen.add(key);
    unique.push(query);
  }
  return unique;
}

function normalizeQuery(query) {
  return String(query || '').replace(/\s+/g, ' ').trim();
}
