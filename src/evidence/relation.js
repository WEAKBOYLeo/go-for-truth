const REFUTE_PATTERNS = [
  /辟谣|不实|虚假|否认|澄清|没有发生|并未|未发生|错误|夸大|误导/,
  /false|fake|hoax|debunk|denied|not true|misleading|incorrect|no evidence/i,
];

const SUPPORT_PATTERNS = [
  /确认|证实|公告|披露|报告|显示|发生|损失|攻击|承认|官方|根据/,
  /confirmed|announced|reported|according to|shows|occurred|attack|loss|official/i,
];

const CONTEXT_PATTERNS = [
  /背景|分析|解释|时间线|观点|评论|可能|疑似|传闻/,
  /background|analysis|context|timeline|alleged|rumor|reportedly/i,
];

const STOP_WORDS = new Set([
  'the', 'and', 'that', 'this', 'with', 'from', 'have', 'has', 'was', 'were',
  '一个', '这个', '那个', '已经', '进行', '相关', '消息', '表示', '声称', '某项目',
]);

export function inferEvidenceRelation(claim, evidence) {
  const analysis = analyzeEvidenceRelation(claim, evidence);
  return analysis.relation;
}

export function relationConfidence(claim, evidence) {
  const analysis = analyzeEvidenceRelation(claim, evidence);
  return analysis.relationScore;
}

export function analyzeEvidenceRelation(claim, evidence) {
  const text = `${evidence.title || ''}\n${evidence.snippet || ''}`.trim();
  if (!text) {
    return {
      relation: 'unknown',
      relationScore: 0,
      relationRationale: 'Evidence has no title or snippet to compare with the claim.',
    };
  }

  const relevance = lexicalOverlap(claim.text, text);
  const hasRefuteSignal = REFUTE_PATTERNS.some((pattern) => pattern.test(text));
  const hasSupportSignal = SUPPORT_PATTERNS.some((pattern) => pattern.test(text));
  const hasContextSignal = CONTEXT_PATTERNS.some((pattern) => pattern.test(text));
  const score = buildRelationScore({ relevance, evidence });

  if (hasRefuteSignal && relevance >= 0.08) {
    return {
      relation: 'refutes',
      relationScore: score,
      relationRationale: `Refutation/correction language was detected and lexical overlap with the claim is ${round3(relevance)}.`,
    };
  }
  if (hasSupportSignal && relevance >= 0.1) {
    return {
      relation: 'supports',
      relationScore: score,
      relationRationale: `Supportive factual language was detected and lexical overlap with the claim is ${round3(relevance)}.`,
    };
  }
  if (hasContextSignal || relevance >= 0.05) {
    return {
      relation: 'context',
      relationScore: score,
      relationRationale: `Evidence appears relevant as context; direct support/refutation signals were insufficient. Lexical overlap is ${round3(relevance)}.`,
    };
  }
  return {
    relation: 'unknown',
    relationScore: score,
    relationRationale: `Evidence relation is unknown because overlap with the claim is only ${round3(relevance)} and no clear support/refutation signal was found.`,
  };
}

function buildRelationScore({ relevance, evidence }) {
  const sourceBoost = evidence.sourceType === 'official' ? 0.2 : evidence.sourceType === 'media' || evidence.sourceType === 'security' ? 0.12 : 0;
  const scoreBoost = typeof evidence.searchScore === 'number' ? Math.min(0.2, Math.max(0, evidence.searchScore) * 0.2) : 0;
  return round3(Math.min(1, relevance + sourceBoost + scoreBoost));
}

function lexicalOverlap(left, right) {
  const leftTerms = tokenize(left);
  const rightTerms = new Set(tokenize(right));
  if (leftTerms.length === 0 || rightTerms.size === 0) return 0;
  const matches = leftTerms.filter((term) => rightTerms.has(term)).length;
  return matches / Math.max(leftTerms.length, 1);
}

function tokenize(text) {
  const value = String(text);
  const asciiTerms = value
    .toLowerCase()
    .match(/[a-z0-9][a-z0-9-]{2,}/g) || [];

  const cjkTerms = [];
  const cjkRuns = value.match(/[\p{Script=Han}]{2,}/gu) || [];
  for (const run of cjkRuns) {
    cjkTerms.push(run);
    for (const size of [2, 3, 4]) {
      for (let index = 0; index <= run.length - size; index += 1) {
        cjkTerms.push(run.slice(index, index + size));
      }
    }
  }

  return [...asciiTerms, ...cjkTerms]
    .map((term) => term.trim())
    .filter((term) => term.length >= 2 && !STOP_WORDS.has(term));
}

function round3(value) {
  return Number(Number(value || 0).toFixed(3));
}
