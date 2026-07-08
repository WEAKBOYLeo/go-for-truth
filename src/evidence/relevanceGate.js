const STOP_WORDS = new Set([
  'the', 'and', 'that', 'this', 'with', 'from', 'have', 'has', 'was', 'were', 'are', 'for', 'about',
  '一个', '这个', '那个', '已经', '进行', '相关', '消息', '表示', '声称', '某项目', '官方', '来源',
]);

export function evaluateEvidenceRelevance(claim, evidence, options = {}) {
  const text = `${evidence.title || ''}\n${evidence.snippet || evidence.content || ''}`.trim();
  const signalLexical = lexicalOverlap(claim.text || '', text);
  const signalSearch = clamp01(Number(evidence.searchScore ?? evidence.score ?? 0));
  const signalEntity = hasEntityHit(claim, text) ? 0.3 : 0;
  const listingPenalty = evidence.isListingPage ? 0.2 : 1;
  const rawScore = clamp01(Math.max(signalLexical, signalSearch * 0.7) + signalEntity);
  const relevanceScore = round3(rawScore * listingPenalty);
  const rejectThreshold = options.rejectThreshold ?? 0.05;
  const passThreshold = options.passThreshold ?? 0.15;
  const gate = relevanceScore >= passThreshold ? 'pass' : relevanceScore >= rejectThreshold ? 'low_relevance' : 'reject';

  return {
    relevanceScore,
    relevanceGate: gate,
    relevanceSignals: {
      lexical: round3(signalLexical),
      search: round3(signalSearch),
      entity: signalEntity,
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

function hasEntityHit(claim, text) {
  const value = String(text || '').toLowerCase();
  const entities = claim.entities?.length ? claim.entities : inferEntities(claim.text || '');
  return entities.some((entity) => String(entity).length >= 2 && value.includes(String(entity).toLowerCase()));
}

function inferEntities(text) {
  const ascii = String(text).match(/[A-Z][A-Za-z0-9_-]{2,}/g) || [];
  const cjk = String(text).match(/[\p{Script=Han}A-Za-z0-9_-]*(项目|团队|公司|协议|机构|政府|交易所|基金|DAO)[\p{Script=Han}A-Za-z0-9_-]*/gu) || [];
  return [...new Set([...ascii, ...cjk])].slice(0, 5);
}

function clamp01(value) {
  if (Number.isNaN(value)) return 0;
  return Math.max(0, Math.min(1, Number(value)));
}

function round3(value) {
  return Number(Number(value || 0).toFixed(3));
}
