import { hashObject } from '../audit/hash.js';
import { parseModelJson, repairJsonPrompt } from '../gonka/parseModelJson.js';
import { loadModelRouting, resolveRoute } from './modelRouting.js';

export class RoutedModelProvider {
  constructor(config, warnings = []) {
    this.config = config;
    this.warnings = warnings;
    this.loadedRouting = loadModelRouting(config, warnings);
    if (!this.loadedRouting) throw new Error('Routed model provider requires a valid model-routing.json.');
  }

  async completeJson({ role, messages, model }) {
    const resolved = resolveRoute(this.loadedRouting, role, model);
    const inputHash = hashObject({ role, messages, route: `${resolved.providerId}/${resolved.modelId}`, provider: 'routing' });
    const startedAt = Date.now();
    let raw = '';
    let requestId;
    let responseId;
    let usage;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), resolved.request.timeoutMs);
      const response = await fetch(resolveChatCompletionsEndpoint(resolved.provider), {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${resolved.provider.apiKey}`,
        },
        body: JSON.stringify({
          model: resolved.modelId,
          messages,
          temperature: resolved.request.temperature,
          max_tokens: resolved.request.maxTokens,
          response_format: { type: 'json_object' },
        }),
      });

      clearTimeout(timeout);
      requestId = response.headers.get('x-request-id') || response.headers.get('request-id') || undefined;
      const payload = await response.json();
      responseId = payload.id;
      usage = normalizeUsage(payload.usage);
      raw = payload.choices?.[0]?.message?.content || JSON.stringify(payload);
      if (!response.ok) throw new Error(payload.error?.message || `Routed model request failed: ${response.status}`);

      const { json, repaired } = await this.parseOrRepairJson({ role, messages, resolved, raw });
      return { json, raw, trace: this.trace({ role, resolved, requestId, responseId, usage, inputHash, raw, fallback: false, repaired, startedAt }) };
    } catch (error) {
      this.warnings.push(`Routed model ${role} failed (${resolved.providerId}/${resolved.modelId}): ${error.message}`);
      const fallback = routedFallbackJsonForRole(role, messages);
      raw = JSON.stringify(fallback);
      return { json: fallback, raw, trace: this.trace({ role, resolved, requestId, responseId, usage, inputHash, raw, fallback: true, repaired: false, startedAt, fallbackReason: error.name === 'AbortError' ? `timeout after ${resolved.request.timeoutMs}ms` : error.message }) };
    }
  }

  async parseOrRepairJson({ role, messages, resolved, raw }) {
    try {
      return { json: parseModelJson(raw), repaired: false };
    } catch (parseError) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), resolved.request.timeoutMs);
      const repairResponse = await fetch(resolveChatCompletionsEndpoint(resolved.provider), {
        method: 'POST',
        signal: controller.signal,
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
          max_tokens: Math.min(resolved.request.maxTokens, 2000),
          response_format: { type: 'json_object' },
        }),
      });
      clearTimeout(timeout);
      const payload = await repairResponse.json();
      const repairedRaw = payload.choices?.[0]?.message?.content || JSON.stringify(payload);
      if (!repairResponse.ok) throw parseError;
      this.warnings.push(`Routed model ${role} output needed JSON repair (${resolved.providerId}/${resolved.modelId}).`);
      return { json: parseModelJson(repairedRaw), repaired: true };
    }
  }

  trace({ role, resolved, requestId, responseId, usage, inputHash, raw, fallback = false, repaired = false, startedAt, fallbackReason }) {
    return {
      role,
      provider: `routing:${resolved.providerId}`,
      model: resolved.modelId,
      routeLabel: resolved.label,
      requestId,
      responseId,
      requestIdUnavailable: !requestId,
      fallback,
      fallbackReason,
      repaired,
      usage: usage || { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      inputHash,
      outputHash: hashObject(raw),
      latencyMs: Math.max(0, Date.now() - startedAt),
      createdAt: new Date().toISOString(),
    };
  }
}

function resolveChatCompletionsEndpoint(provider) {
  const baseUrl = provider.baseUrl.replace(/\/$/, '');
  if (baseUrl.endsWith('/chat/completions')) return baseUrl;
  return `${baseUrl}/chat/completions`;
}

function normalizeUsage(usage = {}) {
  return {
    promptTokens: usage.prompt_tokens ?? usage.promptTokens ?? 0,
    completionTokens: usage.completion_tokens ?? usage.completionTokens ?? 0,
    totalTokens: usage.total_tokens ?? usage.totalTokens ?? 0,
  };
}

function routedFallbackJsonForRole(role, messages = []) {
  if (role === 'claim_extractor') {
    return { claims: [{ text: '模型路由调用失败，无法可靠提取事实声明', category: 'other', importance: 'low' }] };
  }
  if (role === 'information_screener') {
    const content = messages.at(-1)?.content || '';
    const candidateSection = content.split('\n\nCandidates:\n').at(-1) || '';
    const candidateIds = [...candidateSection.matchAll(/"candidateId":\s*"([^"]+)"/g)].map((match) => match[1]);
    return { selected: [], rejected: [...new Set(candidateIds)].map((candidateId) => ({ candidateId, reason: 'Information screening model route failed.' })) };
  }
  if (role === 'verifier_a' || role === 'verifier_b') {
    return { verdict: 'uncertain', score: 50, reasoning: '模型路由调用失败，无法完成真实先验判断。', citedEvidenceIds: [], confidence: 0.3 };
  }
  if (role.includes('challenger') || role === 'challenger') {
    return { confidenceScore: 70, score: 70, challengeText: '模型路由调用失败，当前结论需要人工复核。', reasonClaim: '关键模型路由调用失败。', citedEvidenceIds: [], suggestedSearchQueries: [] };
  }
  if (role.includes('juror') || role === 'rebutter') {
    return { confidenceScore: 45, score: 45, isDuplicate: false, reasonClaim: '模型路由调用失败，陪审结论不可用。', citedEvidenceIds: [], suggestedSearchQueries: [] };
  }
  if (role.includes('severity_assessor')) {
    return { confidenceScore: 50, severityScore: 50, reasonClaim: '模型路由调用失败，严重性评分不可用。', citedEvidenceIds: [] };
  }
  if (role.includes('final_aggregator')) {
    return { confidenceScore: 50, finalScore: 50, summaryReasonClaim: '模型路由调用失败，终审分数降级为不确定。', reasonClaim: '模型路由调用失败。', citedEvidenceIds: [] };
  }
  return { summary: '模型路由调用失败，报告仅包含降级结果。', whyNotHigher: ['关键模型调用失败。'], whyNotLower: ['系统保留了降级报告而非伪造结论。'] };
}
