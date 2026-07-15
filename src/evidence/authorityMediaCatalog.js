const VERY_HIGH = 'very_high';

export const AUTHORITY_MEDIA_CATALOG = Object.freeze([
  source('xinhua', 'Xinhua News Agency', 'CN', ['xinhuanet.com'], { searchLanguage: 'zh', credibilityWeight: 0.96, searchPriorityWeight: 1.1 }),
  source('peoples_daily', "People's Daily", 'CN', ['people.com.cn'], { searchLanguage: 'zh', credibilityWeight: 0.96, searchPriorityWeight: 1.1 }),
  source('cctv_news', 'CCTV News', 'CN', ['cctv.com'], { searchLanguage: 'zh', credibilityWeight: 0.96, searchPriorityWeight: 1.1 }),
  source('cgtn', 'CGTN', 'CN', ['cgtn.com'], { searchLanguage: 'en', credibilityWeight: 0.96, searchPriorityWeight: 1.1 }),
  source('china_daily', 'China Daily', 'CN', ['chinadaily.com.cn'], { searchLanguage: 'en', credibilityWeight: 0.96, searchPriorityWeight: 1.1 }),
  source('caixin', 'Caixin', 'CN', ['caixin.com'], { searchLanguage: 'zh', credibilityWeight: 0.96, searchPriorityWeight: 1.1 }),
  source('yicai', 'Yicai', 'CN', ['yicai.com'], { searchLanguage: 'zh', credibilityWeight: 0.96, searchPriorityWeight: 1.1 }),
  source('the_paper', 'The Paper', 'CN', ['thepaper.cn'], { searchLanguage: 'zh', credibilityWeight: 0.96, searchPriorityWeight: 1.1 }),
  source('associated_press', 'Associated Press', 'US', ['apnews.com'], { searchLanguage: 'en', credibilityWeight: 0.96, searchPriorityWeight: 1.1 }),
  source('new_york_times', 'The New York Times', 'US', ['nytimes.com'], { searchLanguage: 'en', credibilityWeight: 0.96, searchPriorityWeight: 1.1 }),
  source('washington_post', 'The Washington Post', 'US', ['washingtonpost.com'], { searchLanguage: 'en', credibilityWeight: 0.96, searchPriorityWeight: 1.1 }),
  source('wall_street_journal', 'The Wall Street Journal', 'US', ['wsj.com'], { searchLanguage: 'en', credibilityWeight: 0.96, searchPriorityWeight: 1.1 }),
  source('npr', 'NPR', 'US', ['npr.org'], { searchLanguage: 'en', credibilityWeight: 0.96, searchPriorityWeight: 1.1 }),
  source('bloomberg', 'Bloomberg', 'US', ['bloomberg.com'], { searchLanguage: 'en', credibilityWeight: 0.96, searchPriorityWeight: 1.1 }),
  source('reuters', 'Reuters', 'GLOBAL', ['reuters.com'], { searchLanguage: 'en', credibilityWeight: 0.94 }),
  source('bbc', 'BBC News', 'GLOBAL', ['bbc.com', 'bbc.co.uk'], { searchLanguage: 'en', credibilityWeight: 0.94 }),
  source('financial_times', 'Financial Times', 'GLOBAL', ['ft.com'], { searchLanguage: 'en', credibilityWeight: 0.94 }),
  source('britannica', 'Encyclopaedia Britannica', 'KNOWLEDGE', ['britannica.com'], { sourceKind: 'knowledge', searchLanguage: 'en', credibilityWeight: 0.95, searchPriorityWeight: 1.15, knowledgeDomains: ['history', 'anthropology', 'general', 'natural_history'] }),
  source('encyclopedia_of_life', 'Encyclopedia of Life', 'KNOWLEDGE', ['eol.org'], { sourceKind: 'knowledge', searchLanguage: 'en', credibilityWeight: 0.97, searchPriorityWeight: 1.2, knowledgeDomains: ['natural_history'] }),
  source('medlineplus', 'MedlinePlus', 'KNOWLEDGE', ['medlineplus.gov'], { sourceKind: 'knowledge', searchLanguage: 'en', credibilityWeight: 0.98, searchPriorityWeight: 1.2, knowledgeDomains: ['medicine'] }),
]);

export const AUTHORITY_MEDIA_DOMAINS = Object.freeze(AUTHORITY_MEDIA_CATALOG.flatMap((item) => item.domains));

export function buildAuthoritySearchPlans(claim) {
  const knowledgeDomain = claim?.knowledgeDomain || 'general';
  const stableFact = ['stable_fact', 'scientific_fact'].includes(claim?.claimMode);
  const knowledge = AUTHORITY_MEDIA_CATALOG.filter((item) => item.sourceKind === 'knowledge' && stableFact && item.knowledgeDomains.includes(knowledgeDomain));
  const media = AUTHORITY_MEDIA_CATALOG.filter((item) => item.sourceKind === 'media');
  const plans = [];
  if (knowledge.length) plans.push(plan('aq_knowledge', claim.textEn || claim.text, 'authority_knowledge', 'en', knowledge));
  for (const language of ['zh', 'en']) {
    const outlets = media.filter((item) => item.searchLanguage === language);
    if (!outlets.length) continue;
    plans.push(plan(`aq_media_${language}`, language === 'zh' ? claim.textZh || claim.text : claim.textEn || claim.text, 'authority_media', language, outlets));
  }
  return plans;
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
    credibilityWeight: options.credibilityWeight || 0.94,
    searchPriorityWeight: options.searchPriorityWeight || 1,
  });
}

function plan(id, query, type, language, outlets) {
  return {
    id,
    query,
    type,
    language,
    generatedFrom: 'authority_source_catalog',
    searchLane: type,
    includeDomains: outlets.flatMap((item) => item.domains),
  };
}

function normalizeDomain(value) {
  return String(value || '').toLowerCase().replace(/^https?:\/\//, '').split('/')[0].split(':')[0].replace(/^www\./, '');
}
