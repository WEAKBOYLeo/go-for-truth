import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { homedir } from 'node:os';
import { getProviderSecret, resolveSecretDbPath } from './modelSecretStore.js';

export function loadModelRouting(config, warnings = []) {
  const routingPath = resolveRoutingPath(config);
  if (!existsSync(routingPath)) {
    if (config.modelProvider === 'routing') warnings.push(`Model routing file not found: ${routingPath}`);
    return null;
  }

  try {
    const routing = JSON.parse(readFileSync(routingPath, 'utf8'));
    const secretDbPath = resolveSecretDbPath(config, routing);
    return { routingPath, secretDbPath, routing };
  } catch (error) {
    warnings.push(`Failed to load model routing config: ${error.message}`);
    return null;
  }
}

export function resolveRoute(loadedRouting, role, explicitModel) {
  if (!loadedRouting) throw new Error('Model routing is not loaded.');
  const { routing, secretDbPath } = loadedRouting;
  const routeSpec = explicitModel
    ? parseRouteSpec(explicitModel)
    : routing.roles?.[role]
      || routing.roles?.[normalizeV3Role(role)]
      || routing.defaultRoute;

  if (!routeSpec) throw new Error(`No model route configured for role: ${role}`);
  const normalized = normalizeRouteSpec(routeSpec);
  if (!['local-db', 'pi', 'sqlite'].includes(normalized.source)) throw new Error(`Unsupported model route source: ${normalized.source}`);

  const providerConfig = routing.providers?.[normalized.providerId];
  if (!providerConfig) throw new Error(`Provider not found in model routing config: ${normalized.providerId}`);
  const model = providerConfig.models?.find((item) => item.id === normalized.modelId);
  if (!model) throw new Error(`Model not found in model routing config: ${normalized.providerId}/${normalized.modelId}`);
  const secret = getProviderSecret(secretDbPath, normalized.providerId);
  if (!secret?.apiKey) throw new Error(`API key missing in local model secret DB for provider: ${normalized.providerId}`);

  const provider = {
    baseUrl: providerConfig.baseUrl || secret.baseUrl,
    api: providerConfig.api || secret.api,
    apiKey: secret.apiKey,
    compat: providerConfig.compat,
  };
  const api = model.api || provider.api;
  if (api !== 'openai-completions') throw new Error(`Unsupported routed API for now: ${api}`);
  if (!provider.baseUrl) throw new Error(`Provider baseUrl missing: ${normalized.providerId}`);

  return {
    source: normalized.source,
    providerId: normalized.providerId,
    modelId: normalized.modelId,
    label: normalized.label || `${normalized.providerId}/${normalized.modelId}`,
    provider,
    model,
    api,
    request: resolveRequestOptions(routing, normalized),
  };
}

export function buildV3ParticipantsFromRouting(config, warnings = []) {
  if (config.modelProvider !== 'routing') return null;
  const loaded = loadModelRouting(config, warnings);
  if (!loaded) return null;
  const participants = loaded.routing.v3Participants || [];
  if (!participants.length) return null;

  const resolved = participants.map((participant, index) => {
    const route = resolveRoute(loaded, `v3_participant_${index + 1}`, participant.route || participant.model || participant);
    return {
      label: participant.label || `judge_${String.fromCharCode(97 + index)}`,
      model: `${route.providerId}/${route.modelId}`,
      providerId: route.providerId,
      modelId: route.modelId,
      routeLabel: route.label,
    };
  });

  const seen = new Set();
  return resolved.map((participant, index) => {
    const duplicateModel = seen.has(participant.model);
    seen.add(participant.model);
    return {
      ...participant,
      label: `judge_${String.fromCharCode(97 + index)}${duplicateModel ? '_simulated' : ''}`,
      realIdentity: !duplicateModel,
      independence: duplicateModel ? 'reused_model_clean_prompt' : 'unique_model',
      ...(duplicateModel ? { simulationNote: 'This seat reuses an available model with an independent clean prompt and separate request trace.' } : {}),
    };
  });
}

export function describeLoadedRouting(loadedRouting) {
  if (!loadedRouting) return null;
  const { routingPath, secretDbPath, routing } = loadedRouting;
  return {
    enabled: true,
    routingPath,
    secretDbPath,
    requestDefaults: sanitizeRequestOptions(routing.requestDefaults || routing.request || {}),
    providers: Object.fromEntries(Object.entries(routing.providers || {}).map(([providerId, provider]) => [providerId, {
      baseUrl: provider.baseUrl,
      api: provider.api,
      models: (provider.models || []).map((model) => ({ id: model.id, name: model.name, api: model.api, contextWindow: model.contextWindow })),
    }])),
    defaultRoute: sanitizeRouteSpec(routing.defaultRoute),
    roles: Object.fromEntries(Object.entries(routing.roles || {}).map(([role, spec]) => [role, sanitizeRouteSpec(spec)])),
    v3Participants: describeV3Participants(routing.v3Participants || []),
  };
}

function describeV3Participants(participants) {
  const seen = new Set();
  return participants
    .map((participant, index) => ({
      label: participant.label || `judge_${String.fromCharCode(97 + index)}`,
      route: sanitizeRouteSpec(participant.route || participant.model || participant),
    }))
    .map((participant, index) => {
      const key = `${participant.route.providerId}/${participant.route.modelId}`;
      const duplicateModel = seen.has(key);
      seen.add(key);
      return {
        ...participant,
        label: `judge_${String.fromCharCode(97 + index)}${duplicateModel ? '_simulated' : ''}`,
        realIdentity: !duplicateModel,
        independence: duplicateModel ? 'reused_model_clean_prompt' : 'unique_model',
      };
    });
}

function resolveRoutingPath(config) {
  const configured = config.modelRoutingPath || 'model-routing.json';
  return isAbsolute(configured) ? configured : resolve(config.cwd || process.cwd(), configured);
}

function normalizeV3Role(role) {
  if (role.startsWith('v3_challenger')) return 'v3_challenger';
  if (role.startsWith('v3_juror')) return 'v3_juror';
  if (role.startsWith('v3_severity_assessor')) return 'v3_severity_assessor';
  if (role.startsWith('v3_final_aggregator')) return 'v3_final_aggregator';
  return role;
}

function normalizeRouteSpec(spec) {
  if (typeof spec === 'string') return parseRouteSpec(spec);
  return {
    source: spec.source || 'local-db',
    providerId: spec.providerId || spec.provider,
    modelId: spec.modelId || spec.model,
    label: spec.label,
  };
}

function parseRouteSpec(value) {
  const [providerId, ...rest] = String(value).split('/');
  if (rest.length === 0) return { source: 'local-db', providerId: 'deepseek', modelId: providerId };
  return { source: 'local-db', providerId, modelId: rest.join('/') };
}

function sanitizeRouteSpec(spec) {
  const normalized = normalizeRouteSpec(spec);
  return {
    source: normalized.source,
    providerId: normalized.providerId,
    modelId: normalized.modelId,
    label: normalized.label,
  };
}

function resolveRequestOptions(routing, route) {
  const defaults = routing.requestDefaults || routing.request || {};
  const routeKey = `${route.providerId}/${route.modelId}`;
  const routeOverride = routing.routeOptions?.[routeKey] || routing.routeOptions?.[route.modelId] || {};
  return {
    maxTokens: clampInteger(routeOverride.maxTokens ?? defaults.maxTokens ?? 2000, 128, 8000),
    timeoutMs: clampInteger(routeOverride.timeoutMs ?? defaults.timeoutMs ?? 45000, 5000, 300000),
    temperature: clampNumber(routeOverride.temperature ?? defaults.temperature ?? 0.1, 0, 2),
  };
}

function sanitizeRequestOptions(options) {
  return {
    maxTokens: options.maxTokens ?? 2000,
    timeoutMs: options.timeoutMs ?? 45000,
    temperature: options.temperature ?? 0.1,
  };
}

function clampInteger(value, min, max) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return min;
  return Math.max(min, Math.min(max, Math.round(numeric)));
}

function clampNumber(value, min, max) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return min;
  return Math.max(min, Math.min(max, numeric));
}
