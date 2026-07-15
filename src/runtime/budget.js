const PROFILES = {
  fast: {
    mode: 'fast',
    challengeIntensity: 'fast',
    enableLegacyFollowUpSearch: false,
    v3ChallengeSearchCycles: 0,
    maxClaims: 4,
    initialQueryBudget: 2,
    followUpBudget: 1,
    searchResultsPerQuery: 3,
    followUpSearchResultsPerQuery: 2,
    followUpMaxChallenges: 1,
    followUpMaxQueriesPerChallenge: 1,
    v3MaxChallengeCycles: 1,
    v3RequiredSaturationCycles: 1,
    v3MaxSearchCallsPerMetaVerdict: 0,
    stageTimeoutMs: {
      normalize_input: 10_000,
      extract_claims: 45_000,
      claim_total: 600_000,
      query_plan: 5_000,
      evidence_room: 240_000,
      verifier_and_challenge: 90_000,
      rebuttals: 60_000,
      follow_up_search: 45_000,
      v3_challenge_jury: 360_000,
      severity: 60_000,
      final_aggregation: 90_000,
      report_write: 30_000,
      anchor: 20_000,
      total: 900_000,
    },
  },
  medium: {
    mode: 'medium',
    challengeIntensity: 'medium',
    enableLegacyFollowUpSearch: false,
    v3ChallengeSearchCycles: 1,
    maxClaims: 4,
    initialQueryBudget: 4,
    followUpBudget: 2,
    searchResultsPerQuery: 5,
    followUpSearchResultsPerQuery: 4,
    followUpMaxChallenges: 2,
    followUpMaxQueriesPerChallenge: 2,
    v3MaxChallengeCycles: 3,
    v3RequiredSaturationCycles: 1,
    v3MaxSearchCallsPerMetaVerdict: 1,
    stageTimeoutMs: {
      normalize_input: 15_000,
      extract_claims: 90_000,
      claim_total: 1_200_000,
      query_plan: 5_000,
      evidence_room: 360_000,
      verifier_and_challenge: 180_000,
      rebuttals: 120_000,
      follow_up_search: 120_000,
      v3_challenge_jury: 900_000,
      severity: 180_000,
      final_aggregation: 180_000,
      report_write: 30_000,
      anchor: 20_000,
      total: 1_800_000,
    },
  },
  forever: {
    mode: 'forever',
    challengeIntensity: 'forever',
    enableLegacyFollowUpSearch: false,
    v3ChallengeSearchCycles: 10,
    maxClaims: 6,
    initialQueryBudget: 6,
    followUpBudget: 3,
    searchResultsPerQuery: 7,
    followUpSearchResultsPerQuery: 5,
    followUpMaxChallenges: 3,
    followUpMaxQueriesPerChallenge: 3,
    v3MaxChallengeCycles: 10,
    v3RequiredSaturationCycles: 1,
    v3MaxSearchCallsPerMetaVerdict: 1,
    stageTimeoutMs: {
      normalize_input: 20_000,
      extract_claims: 120_000,
      claim_total: 4_200_000,
      query_plan: 10_000,
      evidence_room: 600_000,
      verifier_and_challenge: 300_000,
      rebuttals: 240_000,
      follow_up_search: 240_000,
      v3_challenge_jury: 3_600_000,
      severity: 360_000,
      final_aggregation: 300_000,
      report_write: 45_000,
      anchor: 30_000,
      total: 5_400_000,
    },
  },
};

export function buildRuntimeBudget(config = {}) {
  const mode = normalizeBudgetMode(config.budgetMode || process.env.GTA_BUDGET_MODE || 'medium');
  const profile = structuredClone(PROFILES[mode]);
  applyNumericOverrides(profile);
  return profile;
}

export function normalizeBudgetMode(value) {
  const aliases = { normal: 'medium', strict: 'forever' };
  const normalized = aliases[value] || value;
  return ['fast', 'medium', 'forever'].includes(normalized) ? normalized : 'medium';
}

function applyNumericOverrides(profile) {
  overrideNumber(profile, 'maxClaims', 'GTA_MAX_CLAIMS');
  overrideNumber(profile, 'initialQueryBudget', 'GTA_INITIAL_QUERY_BUDGET');
  overrideNumber(profile, 'followUpBudget', 'GTA_FOLLOW_UP_BUDGET');
  overrideNumber(profile, 'searchResultsPerQuery', 'GTA_SEARCH_RESULTS_PER_QUERY');
  overrideNumber(profile, 'followUpSearchResultsPerQuery', 'GTA_FOLLOW_UP_SEARCH_RESULTS_PER_QUERY');
  overrideNumber(profile, 'followUpMaxChallenges', 'GTA_FOLLOW_UP_MAX_CHALLENGES');
  overrideNumber(profile, 'followUpMaxQueriesPerChallenge', 'GTA_FOLLOW_UP_MAX_QUERIES_PER_CHALLENGE');
  overrideNumber(profile, 'v3MaxChallengeCycles', 'GTA_V3_MAX_CHALLENGE_CYCLES');
  overrideNumber(profile, 'v3RequiredSaturationCycles', 'GTA_V3_REQUIRED_SATURATION_CYCLES');
  overrideNumber(profile, 'v3MaxSearchCallsPerMetaVerdict', 'GTA_V3_MAX_SEARCH_CALLS');
  overrideNumber(profile, 'v3ChallengeSearchCycles', 'GTA_V3_CHALLENGE_SEARCH_CYCLES');
  overrideStageTimeouts(profile);
}

function overrideNumber(target, key, envName) {
  const value = Number(process.env[envName]);
  if (Number.isFinite(value)) target[key] = Math.max(0, Math.round(value));
}

function overrideStageTimeouts(profile) {
  const global = Number(process.env.GTA_STAGE_TIMEOUT_MS);
  if (Number.isFinite(global)) {
    for (const key of Object.keys(profile.stageTimeoutMs)) profile.stageTimeoutMs[key] = Math.max(1_000, Math.round(global));
  }
  for (const key of Object.keys(profile.stageTimeoutMs)) {
    const envName = `GTA_TIMEOUT_${key.toUpperCase()}_MS`;
    const value = Number(process.env[envName]);
    if (Number.isFinite(value)) profile.stageTimeoutMs[key] = Math.max(1_000, Math.round(value));
  }
}
