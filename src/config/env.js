import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export function loadDotEnv(cwd = process.cwd()) {
  const envPath = resolve(cwd, '.env');
  if (!existsSync(envPath)) return;
  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!process.env[key]) process.env[key] = value;
  }
}

export function loadConfig(options = {}) {
  loadDotEnv(options.cwd);
  const runtimeProfile = options.runtimeProfile || process.env.GTA_RUNTIME_PROFILE || 'development';
  const explicitProvider = process.env.GTA_MODEL_PROVIDER;
  const modelProvider = options.modelRouting || explicitProvider === 'routing'
    ? 'routing'
    : options.piModels || explicitProvider === 'pi'
      ? 'pi'
      : explicitProvider || (process.env.GONKA_BROKER_API_KEY ? 'gonka' : 'routing');
  const useMocks = Boolean(options.mock || process.env.GTA_USE_MOCKS === 'true');
  const tavilyApiKey = process.env.TAVILY_API_KEY || loadTavilyConfigApiKey();
  const defaultGonkaBaseUrl = 'https://api.gonkarouter.io/v1';
  const defaultClaimModel = 'moonshotai/Kimi-K2.6';
  const defaultVerifierB = 'MiniMaxAI/MiniMax-M2.7';

  return {
    runtimeProfile,
    competitionMode: runtimeProfile === 'competition',
    useMocks,
    modelProvider,
    piModelsPath: process.env.PI_MODELS_PATH || '',
    modelRoutingPath: options.modelRoutingPath || process.env.GTA_MODEL_ROUTING_PATH || 'model-routing.json',
    modelSecretDbPath: options.modelSecretDbPath || process.env.GTA_MODEL_SECRET_DB || '',
    budgetMode: options.budgetMode || process.env.GTA_BUDGET_MODE || 'medium',
    outputLanguage: normalizeOutputLanguage(options.outputLanguage || process.env.GTA_OUTPUT_LANGUAGE || 'zh'),
    stageLogLevel: options.stageLogLevel || process.env.GTA_STAGE_LOG_LEVEL || 'summary',
    cwd: options.cwd || process.cwd(),
    reportsDir: process.env.GTA_REPORTS_DIR || 'reports',
    searchProvider: process.env.GTA_SEARCH_PROVIDER || 'auto',
    tavilyCommand: process.env.TAVILY_COMMAND || 'tavily',
    tavilyApiKey,
    searchTimeoutMs: numberEnv('GTA_SEARCH_TIMEOUT_MS', 30_000),
    modelRequestTimeoutMs: numberEnv('GTA_MODEL_REQUEST_TIMEOUT_MS', 90_000),
    enableUrlFetch: runtimeProfile === 'competition' || process.env.GTA_ENABLE_URL_FETCH === '1' || process.env.GTA_ENABLE_URL_FETCH === 'true',
    urlFetchTimeoutMs: numberEnv('GTA_URL_FETCH_TIMEOUT_MS', 8_000),
    urlFetchMaxBytes: numberEnv('GTA_URL_FETCH_MAX_BYTES', 1_500_000),
    urlFetchMaxRedirects: numberEnv('GTA_URL_FETCH_MAX_REDIRECTS', 2),
    anchorMode: process.env.GTA_ANCHOR_MODE || 'local',
    anchorTxHash: process.env.GTA_ANCHOR_TX_HASH || '',
    anchorExplorerUrl: process.env.GTA_ANCHOR_EXPLORER_URL || '',
    gonka: {
      baseUrl: process.env.GONKA_BROKER_URL || defaultGonkaBaseUrl,
      apiKey: process.env.GONKA_BROKER_API_KEY || '',
      defaultModel: process.env.GONKA_MODEL || process.env.GONKA_MODEL_CLAIM || defaultClaimModel,
      modelClaim: process.env.GONKA_MODEL_CLAIM || process.env.GONKA_MODEL || defaultClaimModel,
      modelVerifierA: process.env.GONKA_MODEL_VERIFIER_A || process.env.GONKA_MODEL_A || defaultClaimModel,
      modelVerifierB: process.env.GONKA_MODEL_VERIFIER_B || process.env.GONKA_MODEL_B || defaultVerifierB,
      modelChallenger: process.env.GONKA_MODEL_CHALLENGER || process.env.GONKA_MODEL_B || defaultVerifierB,
      modelRebutter: process.env.GONKA_MODEL_REBUTTER || process.env.GONKA_MODEL_A || defaultClaimModel,
      modelAggregator: process.env.GONKA_MODEL_AGGREGATOR || process.env.GONKA_MODEL_C || defaultClaimModel,
      modelA: process.env.GONKA_MODEL_A || defaultClaimModel,
      modelB: process.env.GONKA_MODEL_B || defaultVerifierB,
      modelC: process.env.GONKA_MODEL_C || defaultClaimModel,
      maxRetries: numberEnv('GTA_GONKA_MAX_RETRIES', 3),
      retryBaseMs: numberEnv('GTA_GONKA_RETRY_BASE_MS', 5_000),
    },
    v3: {
      enabled: process.env.GTA_V3_ENABLED !== 'false',
      selfVetoThreshold: numberEnv('GTA_V3_SELF_VETO_THRESHOLD', 58),
      juryAdmissionThreshold: numberEnv('GTA_V3_JURY_ADMISSION_THRESHOLD', 62),
      maxChallengeCycles: numberEnv('GTA_V3_MAX_CHALLENGE_CYCLES', 2),
      maxSearchCallsPerMetaVerdict: numberEnv('GTA_V3_MAX_SEARCH_CALLS', 0),
      severityMediumDisagreementGap: numberEnv('GTA_V3_SEVERITY_MEDIUM_GAP', 15),
      severityHighDisagreementGap: numberEnv('GTA_V3_SEVERITY_HIGH_GAP', 30),
      finalLowAgreementGap: numberEnv('GTA_V3_FINAL_LOW_GAP', 18),
      finalDisputedGap: numberEnv('GTA_V3_FINAL_DISPUTED_GAP', 30),
    },
  };
}

function loadTavilyConfigApiKey() {
  try {
    const configPath = join(homedir(), '.tavily', 'config.json');
    if (!existsSync(configPath)) return '';
    const parsed = JSON.parse(readFileSync(configPath, 'utf8'));
    return typeof parsed.api_key === 'string' ? parsed.api_key : '';
  } catch {
    return '';
  }
}

function normalizeOutputLanguage(value) {
  return String(value || '').toLowerCase().startsWith('en') ? 'en' : 'zh';
}

function numberEnv(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) ? value : fallback;
}

export function validateCompetitionConfig(config) {
  const reasons = [];
  if (config.runtimeProfile !== 'competition') return { competitionReady: false, reasons: ['GTA_RUNTIME_PROFILE is not competition.'], checks: buildCompetitionChecks(config) };
  if (config.useMocks) reasons.push('GTA_USE_MOCKS must be false.');
  if (config.modelProvider !== 'gonka') reasons.push('GTA_MODEL_PROVIDER must be gonka.');
  if (!config.gonka.baseUrl) reasons.push('GONKA_BROKER_URL is missing.');
  else {
    try {
      const hostname = new URL(config.gonka.baseUrl).hostname.toLowerCase();
      if (hostname !== 'gonkarouter.io' && !hostname.endsWith('.gonkarouter.io')) reasons.push('GONKA_BROKER_URL must use an official gonkarouter.io endpoint.');
    } catch {
      reasons.push('GONKA_BROKER_URL is invalid.');
    }
  }
  if (!config.gonka.apiKey) reasons.push('GONKA_BROKER_API_KEY is missing.');
  if (!config.gonka.defaultModel) reasons.push('At least one Gonka model must be configured.');
  if (config.searchProvider !== 'api') reasons.push('GTA_SEARCH_PROVIDER must be api in competition mode.');
  if (!config.tavilyApiKey) reasons.push('TAVILY_API_KEY is missing.');
  if (!config.enableUrlFetch) reasons.push('GTA_ENABLE_URL_FETCH must be enabled.');
  return { competitionReady: reasons.length === 0, reasons, checks: buildCompetitionChecks(config) };
}

function buildCompetitionChecks(config) {
  let officialEndpoint = false;
  try {
    const hostname = new URL(config.gonka.baseUrl).hostname.toLowerCase();
    officialEndpoint = hostname === 'gonkarouter.io' || hostname.endsWith('.gonkarouter.io');
  } catch { /* invalid URL */ }
  return {
    gonkaProviderConfigured: config.modelProvider === 'gonka' && !config.useMocks,
    gonkaEndpointConfigured: Boolean(config.gonka.baseUrl) && officialEndpoint,
    gonkaApiKeyConfigured: Boolean(config.gonka.apiKey),
    gonkaModelConfigured: Boolean(config.gonka.defaultModel),
    searchConfigured: config.searchProvider === 'api' && Boolean(config.tavilyApiKey),
    urlFetchEnabled: Boolean(config.enableUrlFetch),
  };
}

export function assertCompetitionConfig(config) {
  if (!config.competitionMode) return;
  const validation = validateCompetitionConfig(config);
  if (validation.competitionReady) return;
  const error = new Error(`Competition configuration invalid: ${validation.reasons.join(' ')}`);
  error.code = 'competition_config_invalid';
  error.statusCode = 503;
  error.details = { reasons: validation.reasons, checks: validation.checks };
  throw error;
}

export function validateRuntimeConfig(config) {
  const warnings = [];
  if (!config.useMocks && config.searchProvider === 'api' && !config.tavilyApiKey) warnings.push('TAVILY_API_KEY is missing for API search provider.');
  if (!config.useMocks && config.modelProvider === 'gonka' && (!config.gonka.baseUrl || !config.gonka.apiKey || !config.gonka.defaultModel)) {
    warnings.push(config.competitionMode ? 'Gonka competition configuration is incomplete.' : 'Gonka configuration is incomplete; falling back to mock model provider.');
  }
  if (!config.useMocks && config.modelProvider === 'pi') {
    warnings.push('Using Pi models from local models.json for model reasoning; report will be marked pi_dev_fallback.');
  }
  if (!config.useMocks && config.modelProvider === 'routing') {
    warnings.push('Using project model-routing.json with provider credentials resolved from local SQLite secret DB; report will be marked model_routing_debug.');
  }
  if (!config.useMocks && config.searchProvider !== 'api' && !config.tavilyApiKey) {
    warnings.push('Tavily API key was not found in TAVILY_API_KEY or ~/.tavily/config.json; real evidence search may fail unless the Tavily CLI is already authenticated.');
  }
  return warnings;
}
