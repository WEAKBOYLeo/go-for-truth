import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { hashObject } from '../audit/hash.js';
import { parseModelJson, repairJsonPrompt } from './parseModelJson.js';
import { fetchWithTimeout, classifyFetchError } from '../utils/fetchWithTimeout.js';

const ROLE_MODEL_ALIASES = {
  claim_extractor: 'ds-v4-flash',
  challenger: 'pro',
  rebutter: 'local-minimax',
  aggregator: 'ds-v4-flash',
};

const MODEL_ALIASES = {
  'ds-v4-flash': { providerId: 'deepseek', modelId: 'deepseek-v4-flash' },
  'deepseek-v4-flash': { providerId: 'deepseek', modelId: 'deepseek-v4-flash' },
  pro: { providerId: 'deepseek', modelId: 'deepseek-v4-pro' },
  'ds-v4-pro': { providerId: 'deepseek', modelId: 'deepseek-v4-pro' },
  'deepseek-v4-pro': { providerId: 'deepseek', modelId: 'deepseek-v4-pro' },
  'local-minimax': { providerId: 'local-minimax', modelId: 'minimax2.7' },
  minimax: { providerId: 'local-minimax', modelId: 'minimax2.7' },
  'minimax2.7': { providerId: 'local-minimax', modelId: 'minimax2.7' },
};

export function canUsePiModels(config) {
  return config.modelProvider === 'pi' && existsSync(resolvePiModelsPath(config));
}

export class PiModelProvider {
  constructor(config, warnings) {
    this.config = config;
    this.warnings = warnings;
    this.modelsConfig = readPiModelsConfig(config);
  }

  async completeJson({ role, messages, model }) {
    const resolved = this.resolveRoleModel(role, model);
    const inputHash = hashObject({ role, messages, model: resolved.modelId, provider: resolved.providerId });
    let raw = '';
    let requestId;

    try {
      const response = await fetchWithTimeout(this.resolveChatCompletionsEndpoint(resolved.provider), {
        method: 'POST',
        timeoutMs: this.config.modelRequestTimeoutMs,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${resolved.provider.apiKey}`,
        },
        body: JSON.stringify({
          model: resolved.modelId,
          messages,
          temperature: 0.1,
          max_tokens: 2000,
          response_format: { type: 'json_object' },
        }),
      });

      requestId = response.headers.get('x-request-id') || response.headers.get('request-id') || undefined;
      const payload = await response.json();
      raw = payload.choices?.[0]?.message?.content || JSON.stringify(payload);
      if (!response.ok) throw new Error(payload.error?.message || `Pi model request failed: ${response.status}`);

      const { json, repaired } = await this.parseOrRepairJson({ role, messages, resolved, raw });
      return { json, raw, trace: this.trace(role, resolved, requestId, inputHash, raw, false, repaired) };
    } catch (error) {
      this.warnings.push(`Pi model ${role} call failed (${resolved.providerId}/${resolved.modelId}): ${error.message}`);
      const fallback = piFallbackJsonForRole(role);
      raw = JSON.stringify(fallback);
      return { json: fallback, raw, trace: this.trace(role, resolved, requestId, inputHash, raw, true, false, error.name === 'AbortError' ? `timeout after ${error.timeoutMs || this.config.modelRequestTimeoutMs}ms` : error.message, error.name === 'AbortError' ? 'timeout' : 'failed', classifyFetchError(error)) };
    }
  }

  async parseOrRepairJson({ role, messages, resolved, raw }) {
    try {
      return { json: parseModelJson(raw), repaired: false };
    } catch (parseError) {
      const repairResponse = await fetchWithTimeout(this.resolveChatCompletionsEndpoint(resolved.provider), {
        method: 'POST',
        timeoutMs: this.config.modelRequestTimeoutMs,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${resolved.provider.apiKey}`,
        },
        body: JSON.stringify({
          model: resolved.modelId,
          messages: [
            ...messages.slice(0, 1),
            { role: 'user', content: repairJsonPrompt(raw) },
          ],
          temperature: 0,
          max_tokens: 2000,
          response_format: { type: 'json_object' },
        }),
      });
      const payload = await repairResponse.json();
      const repairedRaw = payload.choices?.[0]?.message?.content || JSON.stringify(payload);
      if (!repairResponse.ok) throw parseError;
      this.warnings.push(`Pi model ${role} output needed JSON repair (${resolved.providerId}/${resolved.modelId}).`);
      return { json: parseModelJson(repairedRaw), repaired: true };
    }
  }

  resolveRoleModel(role, explicitModel) {
    const alias = explicitModel || ROLE_MODEL_ALIASES[role] || ROLE_MODEL_ALIASES.aggregator;
    const mapped = MODEL_ALIASES[alias] || findModelById(this.modelsConfig, alias);
    if (!mapped) throw new Error(`Unknown Pi model alias: ${alias}`);

    const provider = this.modelsConfig.providers?.[mapped.providerId];
    if (!provider) throw new Error(`Pi provider not found: ${mapped.providerId}`);

    const model = provider.models?.find((item) => item.id === mapped.modelId);
    if (!model) throw new Error(`Pi model not found: ${mapped.providerId}/${mapped.modelId}`);

    if (provider.api !== 'openai-completions' && model.api !== 'openai-completions') {
      throw new Error(`Unsupported Pi model API for V1: ${provider.api || model.api}`);
    }

    if (!provider.apiKey) throw new Error(`Pi provider API key missing: ${mapped.providerId}`);

    return {
      providerId: mapped.providerId,
      modelId: mapped.modelId,
      provider,
      model,
    };
  }

  resolveChatCompletionsEndpoint(provider) {
    const baseUrl = provider.baseUrl.replace(/\/$/, '');
    if (baseUrl.endsWith('/chat/completions')) return baseUrl;
    return `${baseUrl}/chat/completions`;
  }

  trace(role, resolved, requestId, inputHash, raw, fallback = false, repaired = false, fallbackReason, callStatus, errorType) {
    return {
      role,
      provider: `pi:${resolved.providerId}`,
      model: resolved.modelId,
      requestId,
      requestIdUnavailable: !requestId,
      fallback,
      fallbackReason,
      callStatus: callStatus || (fallback ? 'fallback' : 'ok'),
      errorType,
      timeoutMs: this.config.modelRequestTimeoutMs,
      repaired,
      inputHash,
      outputHash: hashObject(raw),
      createdAt: new Date().toISOString(),
    };
  }
}

function readPiModelsConfig(config) {
  const path = resolvePiModelsPath(config);
  if (!existsSync(path)) throw new Error(`Pi models config not found: ${path}`);
  return JSON.parse(readFileSync(path, 'utf8'));
}

function resolvePiModelsPath(config) {
  return config.piModelsPath || join(homedir(), '.pi', 'agent', 'models.json');
}

function findModelById(modelsConfig, modelId) {
  for (const [providerId, provider] of Object.entries(modelsConfig.providers || {})) {
    if (provider.models?.some((model) => model.id === modelId)) return { providerId, modelId };
  }
  return null;
}

function piFallbackJsonForRole(role) {
  if (role === 'claim_extractor') {
    return {
      claims: [
        {
          text: '模型调用失败，无法可靠提取事实声明',
          category: 'other',
          importance: 'low',
        },
      ],
    };
  }
  if (role === 'challenger') {
    return {
      challenges: [
        {
          text: '模型调用失败，当前无法形成真实基于证据的质疑。',
          failureMode: 'other',
          severity: 0.8,
          plausibility: 0.8,
          evidenceGap: 0.9,
          requiredEvidence: ['需要恢复模型调用后重新生成质疑'],
          citedEvidenceIds: [],
        },
      ],
    };
  }
  if (role === 'rebutter') {
    return {
      position: 'uncertain',
      reasoning: '模型调用失败，无法完成真实 rebuttal。',
      citedEvidenceIds: [],
      confidence: 0.3,
    };
  }
  return {
    summary: '模型调用失败，报告仅包含降级结果。',
    whyNotHigher: ['关键模型推理失败。'],
    whyNotLower: ['系统保留了降级报告而非伪造结论。'],
  };
}
