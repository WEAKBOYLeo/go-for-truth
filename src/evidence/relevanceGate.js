const STOP_WORDS = new Set([
  'the', 'and', 'that', 'this', 'with', 'from', 'have', 'has', 'was', 'were', 'are', 'for', 'about',
  '一个', '这个', '那个', '已经', '进行', '相关', '消息', '表示', '声称', '某项目', '官方', '来源',
]);

export function evaluateEvidenceRelevance(claim, evidence, options = {}) {
  const text = `${evidence.title || ''}\n${evidence.snippet || evidence.content || ''}`.trim();
  const variants = claimVariants(claim);
  const signalLexical = Math.max(...variants.map((variant) => lexicalOverlap(variant, text)), 0);
  const signalSearch = clamp01(Number(evidence.searchScore ?? evidence.score ?? 0));
  const signalEntity = entityOverlap(claim, text);
  const signalSlot = invariantSlotOverlap(claim, text);
  const listingPenalty = evidence.isListingPage ? 0.2 : 1;
  const hasClaimAnchor = signalLexical >= 0.08 || signalEntity > 0 || signalSlot >= 0.25;
  const rawScore = hasClaimAnchor
    ? clamp01(signalLexical * 0.55 + signalEntity * 0.20 + signalSlot * 0.15 + signalSearch * 0.10)
    : 0;
  const relevanceScore = round3(rawScore * listingPenalty);
  const rejectThreshold = options.rejectThreshold ?? 0.08;
  const passThreshold = options.passThreshold ?? 0.18;
  const gate = !hasClaimAnchor || relevanceScore < rejectThreshold
    ? 'reject'
    : relevanceScore >= passThreshold
      ? 'pass'
      : 'low_relevance';

  return {
    relevanceScore,
    relevanceGate: gate,
    relevanceSignals: {
      lexical: round3(signalLexical),
      search: round3(signalSearch),
      entity: signalEntity,
      invariantSlot: round3(signalSlot),
      hasClaimAnchor,
      listingPenalty,
    },
  };
}

export function lexicalOverlap(left, right) {
  const leftTerms = tokenize(left);
  const rightTerms = new Set(tokenize(right));
  if (leftTerms.length === 0 || rightTerms.size === 0) return 0;
  const matches = leftTerms.filter((term) => rightTerms.has(term)).length;
  return matches / Math.max(leftTerms.length, 1);
}

export function tokenize(text) {
  const value = String(text || '');
  const asciiTerms = value.toLowerCase().match(/[a-z0-9][a-z0-9-]{2,}/g) || [];
  const cjkTerms = [];
  const cjkRuns = value.match(/[\p{Script=Han}]{2,}/gu) || [];
  for (const run of cjkRuns) {
    cjkTerms.push(run);
    for (const size of [2, 3, 4]) {
      for (let index = 0; index <= run.length - size; index += 1) cjkTerms.push(run.slice(index, index + size));
    }
  }
  return [...asciiTerms, ...cjkTerms]
    .map((term) => term.trim())
    .filter((term) => term.length >= 2 && !STOP_WORDS.has(term));
}

function claimVariants(claim = {}) {
  return [...new Set([claim.text, claim.textZh, claim.textEn, claim.textOriginal].map(String).map((item) => item.trim()).filter(Boolean))];
}

function entityOverlap(claim, text) {
  const value = String(text || '').toLowerCase();
  const entities = [...new Set((claim.entities?.length ? claim.entities : claimVariants(claim).flatMap(inferEntities)).map(String).map((item) => item.trim()).filter((item) => item.length >= 2))];
  if (!entities.length) return 0;
  const matches = entities.filter((entity) => value.includes(entity.toLowerCase())).length;
  return matches / entities.length;
}

function invariantSlotOverlap(claim, text) {
  const values = Object.values(claim.invariantSlots || {}).flatMap((value) => Array.isArray(value) ? value : [value]).map(String).filter(Boolean);
  if (!values.length) return 0;
  const normalizedText = String(text || '').toLowerCase();
  const matches = values.filter((value) => normalizedText.includes(value.toLowerCase()) || lexicalOverlap(value, text) >= 0.6).length;
  return matches / values.length;
}

function inferEntities(text) {
  const value = String(text);
  const properNounPhrases = (value.match(/\b(?:[A-Z][A-Za-z0-9_-]{2,})(?:\s+(?:[A-Z][A-Za-z0-9_-]{2,})){1,5}\b/g) || [])
    .map((item) => item.replace(/^(?:The|This|That)\s+/, '').trim())
    .filter((item) => item.includes(' '));
  const acronyms = value.match(/\b[A-Z][A-Z0-9_-]{2,}\b/g) || [];
  const cjk = value.match(/[\p{Script=Han}A-Za-z0-9_-]*(项目|团队|公司|协议|机构|政府|交易所|基金|物种|昆虫|群岛|岛|DAO)[\p{Script=Han}A-Za-z0-9_-]*/gu) || [];
  return [...new Set([...properNounPhrases, ...acronyms, ...cjk])].slice(0, 8);
}

function clamp01(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.min(1, numeric));
}

function round3(value) {
  return Number(Number(value || 0).toFixed(3));
}
