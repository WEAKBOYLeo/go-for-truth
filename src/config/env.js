import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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
  const modelProvider = options.piModels || process.env.GTA_MODEL_PROVIDER === 'pi'
    ? 'pi'
    : process.env.GTA_MODEL_PROVIDER || 'gonka';
  const useMocks = Boolean(options.mock || process.env.GTA_USE_MOCKS === 'true');
  return {
    useMocks,
    modelProvider,
    piModelsPath: process.env.PI_MODELS_PATH || '',
    reportsDir: process.env.GTA_REPORTS_DIR || 'reports',
    searchProvider: process.env.GTA_SEARCH_PROVIDER || 'auto',
    tavilyCommand: process.env.TAVILY_COMMAND || 'tavily',
    tavilyApiKey: process.env.TAVILY_API_KEY || '',
    gonka: {
      baseUrl: process.env.GONKA_BROKER_URL || '',
      apiKey: process.env.GONKA_BROKER_API_KEY || '',
      defaultModel: process.env.GONKA_MODEL || process.env.GONKA_MODEL_A || '',
      modelA: process.env.GONKA_MODEL_A || process.env.GONKA_MODEL || '',
      modelB: process.env.GONKA_MODEL_B || process.env.GONKA_MODEL || '',
      modelC: process.env.GONKA_MODEL_C || process.env.GONKA_MODEL || '',
    },
  };
}

export function validateRuntimeConfig(config) {
  const warnings = [];
  if (!config.useMocks && config.searchProvider === 'api' && !config.tavilyApiKey) warnings.push('TAVILY_API_KEY is missing for API search provider.');
  if (!config.useMocks && config.modelProvider === 'gonka' && (!config.gonka.baseUrl || !config.gonka.apiKey || !config.gonka.defaultModel)) {
    warnings.push('Gonka configuration is incomplete; falling back to mock model provider.');
  }
  if (!config.useMocks && config.modelProvider === 'pi') {
    warnings.push('Using Pi models from local models.json for model reasoning.');
  }
  return warnings;
}
