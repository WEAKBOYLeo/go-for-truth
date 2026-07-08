import { hashObject } from '../audit/hash.js';
import { parseModelJson, repairJsonPrompt, stripThinking } from './parseModelJson.js';
import { canUsePiModels, PiModelProvider } from './piModelProvider.js';
import { RoutedModelProvider } from '../models/routedModelProvider.js';
import { fetchWithTimeout, classifyFetchError } from '../utils/fetchWithTimeout.js';

export function createModelProvider(config, warnings = []) {
  if (config.useMocks) return new MockModelProvider(config);
  if (config.modelProvider === 'routing') return new RoutedModelProvider(config, warnings);

  const hasGonka = config.modelProvider === 'gonka'
    && config.gonka.baseUrl
    && config.gonka.apiKey
    && config.gonka.defaultModel;
  if (hasGonka) return new GonkaModelProvider(config, warnings);

  if (config.modelProvider === 'pi' && canUsePiModels(config)) return new PiModelProvider(config, warnings);

  if (config.modelProvider === 'pi') warnings.push('Pi model provider was requested but local models.json is unavailable; falling back to mock model provider.');
  if (config.modelProvider === 'gonka') warnings.push('Gonka model provider was requested but configuration is incomplete; falling back to mock model provider.');
  return new MockModelProvider(config);
}

class GonkaModelProvider {
  constructor(config, warnings) {
    this.config = config;
    this.warnings = warnings;
  }

  async completeJson({ role, messages, model }) {
    const selectedModel = model || this.selectModel(role);
    const inputHash = hashObject({ role, messages, model: selectedModel, provider: 'gonka' });
    const endpoint = this.resolveEndpoint();
    const startedAt = Date.now();
    let raw = '';
    let requestId;
    let responseId;
    let shardId;
    let usage;

    try {
      const response = await fetchWithTimeout(endpoint, {
        method: 'POST',
        timeoutMs: this.config.modelRequestTimeoutMs,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.config.gonka.apiKey}`,
        },
        body: JSON.stringify({
          model: selectedModel,
          messages,
          temperature: 0.1,
          response_format: { type: 'json_object' },
        }),
      });

      requestId = response.headers.get('x-request-id') || response.headers.get('request-id') || undefined;
      shardId = response.headers.get('x-devshard-id') || undefined;
      const payload = await response.json();
      responseId = payload.id;
      usage = normalizeUsage(payload.usage);
      raw = stripThinking(payload.choices?.[0]?.message?.content || JSON.stringify(payload));
      if (!response.ok) throw new Error(payload.error?.message || `Gonka request failed: ${response.status}`);

      const { json, repaired } = await this.parseOrRepairJson({ role, messages, model: selectedModel, raw });
      return {
        json,
        raw,
        trace: this.trace({ role, model: selectedModel, requestId, responseId, shardId, usage, inputHash, raw, fallback: false, repaired, startedAt }),
      };
    } catch (error) {
      this.warnings.push(`Gonka ${role} call failed: ${error.message}`);
      const fallback = mockJsonForRole(role, messages);
      raw = JSON.stringify(fallback);
      return {
        json: fallback,
        raw,
        trace: this.trace({ role, model: selectedModel, requestId, responseId, shardId, usage, inputHash, raw, fallback: true, repaired: false, startedAt, fallbackReason: error.name === 'AbortError' ? `timeout after ${error.timeoutMs || this.config.modelRequestTimeoutMs}ms` : error.message, callStatus: error.name === 'AbortError' ? 'timeout' : 'failed', errorType: classifyFetchError(error), timeoutMs: this.config.modelRequestTimeoutMs }),
      };
    }
  }

  async parseOrRepairJson({ role, messages, model, raw }) {
    try {
      return { json: parseModelJson(raw), repaired: false };
    } catch (parseError) {
      const response = await fetchWithTimeout(this.resolveEndpoint(), {
        method: 'POST',
        timeoutMs: this.config.modelRequestTimeoutMs,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.config.gonka.apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            ...messages.slice(0, 1),
            { role: 'user', content: repairJsonPrompt(raw) },
          ],
          temperature: 0,
          response_format: { type: 'json_object' },
        }),
      });
      const payload = await response.json();
      const repairedRaw = stripThinking(payload.choices?.[0]?.message?.content || JSON.stringify(payload));
      if (!response.ok) throw parseError;
      this.warnings.push(`Gonka ${role} output needed JSON repair.`);
      return { json: parseModelJson(repairedRaw), repaired: true };
    }
  }

  selectModel(role) {
    if (role === 'claim_extractor') return this.config.gonka.modelClaim || this.config.gonka.defaultModel;
    if (role === 'verifier_a') return this.config.gonka.modelVerifierA || this.config.gonka.modelA || this.config.gonka.defaultModel;
    if (role === 'verifier_b') return this.config.gonka.modelVerifierB || this.config.gonka.modelB || this.config.gonka.defaultModel;
    if (role === 'challenger') return this.config.gonka.modelChallenger || this.config.gonka.modelB || this.config.gonka.defaultModel;
    if (role === 'rebutter') return this.config.gonka.modelRebutter || this.config.gonka.modelA || this.config.gonka.defaultModel;
    if (role === 'aggregator') return this.config.gonka.modelAggregator || this.config.gonka.defaultModel;
    if (role.startsWith('v3_challenger')) return this.config.gonka.modelChallenger || this.config.gonka.modelB || this.config.gonka.defaultModel;
    if (role.startsWith('v3_juror')) return this.config.gonka.modelRebutter || this.config.gonka.modelA || this.config.gonka.defaultModel;
    if (role.startsWith('v3_severity_assessor')) return this.config.gonka.modelC || this.config.gonka.modelAggregator || this.config.gonka.defaultModel;
    if (role.startsWith('v3_final_aggregator')) return this.config.gonka.modelAggregator || this.config.gonka.modelC || this.config.gonka.defaultModel;
    return this.config.gonka.defaultModel;
  }

  resolveEndpoint() {
    const base = this.config.gonka.baseUrl.replace(/\/$/, '');
    return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  }

  trace({ role, model, requestId, responseId, shardId, usage, inputHash, raw, fallback = false, repaired = false, startedAt, fallbackReason, callStatus, errorType, timeoutMs }) {
    return {
      role,
      provider: 'gonka',
      model,
      requestId,
      responseId,
      shardId,
      requestIdUnavailable: !requestId,
      fallback,
      fallbackReason,
      callStatus: callStatus || (fallback ? 'fallback' : 'ok'),
      errorType,
      timeoutMs,
      repaired,
      usage: usage || { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      inputHash,
      outputHash: hashObject(raw),
      latencyMs: Math.max(0, Date.now() - startedAt),
      createdAt: new Date().toISOString(),
    };
  }
}

class MockModelProvider {
  constructor(config) {
    this.config = config;
  }

  async completeJson({ role, messages, model = 'mock-gonka-model' }) {
    const startedAt = Date.now();
    const json = mockJsonForRole(role, messages);
    const raw = JSON.stringify(json);
    return {
      json,
      raw,
      trace: {
        role,
        provider: 'mock',
        model,
        requestId: `mock_${role}_${Date.now().toString(36)}`,
        responseId: `mock-response-${Date.now().toString(36)}`,
        shardId: 'mock-shard',
        requestIdUnavailable: false,
        fallback: false,
        repaired: false,
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        inputHash: hashObject({ role, messages, model }),
        outputHash: hashObject(raw),
        latencyMs: Date.now() - startedAt,
        createdAt: new Date().toISOString(),
      },
    };
  }
}

function mockJsonForRole(role, messages = []) {
  const lastMessage = messages.at(-1)?.content || '';
  if (role === 'claim_extractor') {
    const input = lastMessage.split('Input:\n').at(-1)?.trim() || lastMessage;
    const clauses = input.split(/[。.!?！？；;\n]/).map((item) => item.trim()).filter(Boolean);
    return {
      claims: clauses.slice(0, 3).map((text, index) => ({
        text,
        category: detectCategory(text),
        importance: index === 0 ? 'high' : 'medium',
      })),
    };
  }
  if (role === 'verifier_a' || role === 'verifier_b') {
    return {
      verdict: 'uncertain',
      score: role === 'verifier_a' ? 58 : 54,
      reasoning: 'Mock verifier found some relevant evidence but insufficient primary support for a stronger conclusion.',
      citedEvidenceIds: ['ev_001'],
      confidence: 0.58,
    };
  }
  if (role === 'challenger') {
    return {
      challenges: [
        {
          text: '现有证据可能尚未包含原始或官方来源，需要确认该说法是否被权威来源直接支持。',
          failureMode: 'source',
          severity: 0.72,
          plausibility: 0.62,
          evidenceGap: 0.68,
          requiredEvidence: ['官方公告、原始数据或权威媒体报道'],
          citedEvidenceIds: ['ev_001'],
        },
      ],
    };
  }
  if (role === 'rebutter') {
    return {
      position: 'uncertain',
      reasoning: 'Evidence Room 提供了相关上下文，但不足以完全驳回来源单一或原始证据缺失的质疑。',
      citedEvidenceIds: ['ev_001'],
      confidence: 0.62,
    };
  }
  if (role.startsWith('v3_challenger')) {
    return {
      confidenceScore: 72,
      score: 72,
      challengeText: '现有证据尚未充分证明该说法的核心事实直接来自一手来源。',
      reasonClaim: 'Evidence Room 主要提供相关上下文，直接一手支撑仍不足。',
      citedEvidenceIds: ['ev_001'],
      suggestedSearchQueries: [],
    };
  }
  if (role.startsWith('v3_juror')) {
    const hasExistingIndictment = /existingIndictments[\s\S]*ind_/.test(lastMessage);
    return {
      confidenceScore: hasExistingIndictment ? 76 : 68,
      score: hasExistingIndictment ? 76 : 68,
      isDuplicate: hasExistingIndictment,
      duplicateOfEntryId: hasExistingIndictment ? 'ind_001' : undefined,
      reasonClaim: hasExistingIndictment
        ? '该候选质疑与罪证室既有一手来源缺口条目实质重复。'
        : '该质疑聚焦一手来源缺口，和当前罪证室条目不构成明确重复。',
      citedEvidenceIds: ['ev_001'],
      suggestedSearchQueries: [],
    };
  }
  if (role.startsWith('v3_severity_assessor')) {
    return {
      confidenceScore: 66,
      severityScore: 66,
      reasonClaim: '若一手来源缺口成立，会显著削弱事件真实性但不等同于直接反驳。',
      citedEvidenceIds: ['ev_001'],
      suggestedSearchQueries: [],
    };
  }
  if (role.startsWith('v3_final_aggregator')) {
    return {
      confidenceScore: 57,
      finalScore: 57,
      summaryReasonClaim: '证据相关但仍存在经陪审准入的一手来源缺口，最终结论保持谨慎。',
      reasonClaim: '证据相关但仍存在经陪审准入的一手来源缺口，最终结论保持谨慎。',
      citedEvidenceIds: ['ev_001'],
      suggestedSearchQueries: [],
    };
  }
  return {
    summary: '该 claim 存在相关证据，但仍有关键证据缺口，需要谨慎解读。',
    whyNotHigher: ['仍存在未解决的来源或上下文质疑。'],
    whyNotLower: ['Evidence Room 中存在与 claim 相关的外部材料。'],
  };
}

function normalizeUsage(usage = {}) {
  return {
    promptTokens: usage.prompt_tokens ?? usage.promptTokens ?? 0,
    completionTokens: usage.completion_tokens ?? usage.completionTokens ?? 0,
    totalTokens: usage.total_tokens ?? usage.totalTokens ?? 0,
  };
}

function detectCategory(text) {
  if (/\d|万|亿|%|美元|人民币/.test(text)) return 'number';
  if (/表示|称|说|引用|引述/.test(text)) return 'quote';
  if (/导致|造成|因为|由于/.test(text)) return 'causal';
  if (/团队|机构|公司|项目|人物/.test(text)) return 'identity';
  return 'event';
}
