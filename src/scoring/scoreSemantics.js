export const TRUTH_SCORE_BANDS = [
  {
    id: 'highly_credible',
    min: 85,
    max: 100,
    verdict: 'supported',
    label: 'Highly Credible',
    zhLabel: '基本可信',
    description: 'Strong support from evidence and no material unresolved challenge.',
  },
  {
    id: 'mostly_correct',
    min: 75,
    max: 84,
    verdict: 'mostly_correct',
    label: 'Mostly Correct',
    zhLabel: '大体正确但有限定',
    description: 'The core fact is supported, but one or more qualifiers, scope details, or caveats are incomplete.',
  },
  {
    id: 'partially_correct',
    min: 60,
    max: 74,
    verdict: 'partially_correct',
    label: 'Partially Correct',
    zhLabel: '部分正确 / 表达不完整',
    description: 'The claim captures a real subset or overlap of the canonical fact, but omits or overstates important scope.',
  },
  {
    id: 'uncertain_mixed',
    min: 45,
    max: 59,
    verdict: 'uncertain',
    label: 'Uncertain / Mixed',
    zhLabel: '证据混合或不足',
    description: 'Evidence is insufficient, mixed, or materially disputed.',
  },
  {
    id: 'likely_false',
    min: 25,
    max: 44,
    verdict: 'likely_refuted',
    label: 'Likely False',
    zhLabel: '大概率不实',
    description: 'Evidence and unresolved challenges lean against the claim.',
  },
  {
    id: 'highly_doubtful',
    min: 0,
    max: 24,
    verdict: 'refuted',
    label: 'Highly Doubtful',
    zhLabel: '基本不可信',
    description: 'Strong refutation or severe unresolved contradictions.',
  },
];

export const SCORE_DIMENSIONS = {
  priorSupportScore: {
    direction: 'higher_supports_truth',
    publicName: 'Prior Support Score',
    zhName: '先验支持分',
    description: 'V2 evidence + verifier prior before the V3 adversarial indictment process. This is not the final Truth Score.',
  },
  challengeValidityScore: {
    direction: 'higher_means_challenge_more_valid',
    publicName: 'Challenge Validity',
    zhName: '质疑成立度',
    description: 'How credible an admitted challenge is, based on challenger self-score and juror confidence.',
  },
  challengeSeverityScore: {
    direction: 'higher_means_more_damage_if_valid',
    publicName: 'Challenge Severity',
    zhName: '质疑严重度',
    description: 'How damaging the challenge would be to truthfulness if valid.',
  },
  riskImpactScore: {
    direction: 'higher_means_more_downside_risk',
    publicName: 'Risk Impact',
    zhName: '风险杀伤力',
    description: 'Combined downside risk from challenge validity and severity.',
  },
  truthScore: {
    direction: 'higher_supports_truth',
    publicName: 'Truth Score',
    zhName: '真相分',
    description: 'Final event-level V3 truthfulness score. This is the only score exposed as Truth Score.',
  },
};

export function clampScore(value, fallback = 50) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}

export function truthBandFromScore(score) {
  const normalized = clampScore(score);
  return TRUTH_SCORE_BANDS.find((band) => normalized >= band.min && normalized <= band.max) || TRUTH_SCORE_BANDS[2];
}

export function verdictFromUnifiedScore(score) {
  return truthBandFromScore(score).verdict;
}

export function calculateRiskImpactScore(validityScore, severityScore) {
  const validity = clampScore(validityScore, 0) / 100;
  const severity = clampScore(severityScore, 0) / 100;
  return clampScore(validity * severity * 100, 0);
}

export function scoreBandSummary(score) {
  const band = truthBandFromScore(score);
  return {
    score: clampScore(score),
    bandId: band.id,
    verdict: band.verdict,
    label: band.label,
    zhLabel: band.zhLabel,
    description: band.description,
  };
}

export function buildScoreSemanticsSummary() {
  return {
    truthScoreBands: TRUTH_SCORE_BANDS,
    dimensions: SCORE_DIMENSIONS,
    rule: 'Only final event-level V3 output is called Truth Score. V2-derived claim score is Prior Support Score; admitted challenges use Validity, Severity, and Risk Impact.',
  };
}
