const VERY_HIGH = 'very_high';

export const AUTHORITY_MEDIA_CATALOG = Object.freeze([
  source('xinhua', 'Xinhua News Agency', 'CN', ['xinhuanet.com'], { searchLanguage: 'zh' }),
  source('cctv_news', 'CCTV News', 'CN', ['cctv.com'], { searchLanguage: 'zh' }),
  source('peoples_daily', "People's Daily", 'CN', ['people.com.cn'], { searchLanguage: 'zh' }),
  source('associated_press', 'Associated Press', 'US', ['apnews.com'], { searchLanguage: 'en' }),
  source('bbc', 'BBC News', 'UK', ['bbc.com', 'bbc.co.uk'], { searchLanguage: 'en' }),
  source('nhk', 'NHK', 'JP', ['nhk.or.jp'], { searchLanguage: 'en' }),
  source('reuters', 'Reuters', 'GLOBAL', ['reuters.com'], { searchLanguage: 'en' }),
  source('smithsonian', 'Smithsonian Institution', 'KNOWLEDGE', ['si.edu'], {
    sourceKind: 'knowledge', searchLanguage: 'en', knowledgeDomains: ['natural_history', 'history', 'anthropology', 'medicine', 'general', 'news'],
  }),
  source('britannica', 'Encyclopaedia Britannica', 'KNOWLEDGE', ['britannica.com'], {
    sourceKind: 'knowledge', searchLanguage: 'en', knowledgeDomains: ['natural_history', 'history', 'anthropology', 'medicine', 'general', 'news'],
  }),
  source('british_museum', 'British Museum', 'KNOWLEDGE', ['britishmuseum.org'], {
    sourceKind: 'knowledge', searchLanguage: 'en', knowledgeDomains: ['history', 'anthropology', 'general'],
  }),
]);

export const AUTHORITY_MEDIA_DOMAINS = Object.freeze(AUTHORITY_MEDIA_CATALOG.flatMap((item) => item.domains));

export function buildAuthoritySearchPlans(claim = {}) {
  const factual = claim.claimType === 'factual' || ['stable_fact', 'scientific_fact'].includes(claim.claimMode);
  if (factual) {
    const sources = AUTHORITY_MEDIA_CATALOG.filter((item) => item.sourceKind === 'knowledge');
    return [plan('hq_fact_en', claim.textEn || claim.text, 'high_trust_factual', 'en', sources, {
      maxResults: 10,
      selectionLimit: 6,
      topic: 'general',
    })];
  }

  const chinese = AUTHORITY_MEDIA_CATALOG.filter((item) => item.sourceKind === 'media' && item.region === 'CN');
  const international = AUTHORITY_MEDIA_CATALOG.filter((item) => item.sourceKind === 'media' && item.region !== 'CN');
  return [
    plan('hq_news_zh', claim.textZh || claim.text, 'high_trust_news', 'zh', chinese, {
      maxResults: 10,
      selectionLimit: 6,
      topic: 'news',
    }),
    plan('hq_news_en', claim.textEn || claim.text, 'high_trust_news', 'en', international, {
      maxResults: 10,
      selectionLimit: 6,
      topic: 'news',
    }),
  ];
}

export function findAuthorityMedia(domainOrUrl) {
  const domain = normalizeDomain(domainOrUrl);
  if (!domain) return null;
  return AUTHORITY_MEDIA_CATALOG.find((outlet) => outlet.domains.some((candidate) => domain === candidate || domain.endsWith(`.${candidate}`))) || null;
}

export function authorityMediaEvidenceMetadata(domainOrUrl) {
  const outlet = findAuthorityMedia(domainOrUrl);
  if (!outlet) return null;
  return {
    id: outlet.id,
    name: outlet.name,
    region: outlet.region,
    sourceKind: outlet.sourceKind,
    searchLanguage: outlet.searchLanguage,
    knowledgeDomains: outlet.knowledgeDomains,
    credibilityTier: outlet.credibilityTier,
    credibilityWeight: outlet.credibilityWeight,
    searchPriorityWeight: outlet.searchPriorityWeight,
  };
}

function source(id, name, region, domains, options = {}) {
  return Object.freeze({
    id,
    name,
    region,
    domains: Object.freeze(domains),
    sourceKind: options.sourceKind || 'media',
    searchLanguage: options.searchLanguage || 'en',
    knowledgeDomains: Object.freeze(options.knowledgeDomains || []),
    credibilityTier: VERY_HIGH,
    credibilityWeight: 1,
    searchPriorityWeight: 1,
  });
}

function plan(id, query, type, language, outlets, options = {}) {
  return {
    id,
    query: String(query || '').replace(/\s+/g, ' ').trim(),
    type,
    language,
    generatedFrom: 'high_trust_source_catalog',
    searchLane: 'high_trust',
    trustTier: 'high_trust',
    sourceWeight: 1,
    includeDomains: outlets.flatMap((item) => item.domains),
    maxResults: options.maxResults || 10,
    selectionLimit: options.selectionLimit || 6,
    topic: options.topic || 'general',
  };
}

function normalizeDomain(value) {
  return String(value || '').toLowerCase().replace(/^https?:\/\//, '').split('/')[0].split(':')[0].replace(/^www\./, '');
}
