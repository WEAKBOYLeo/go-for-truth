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
  if (config.modelProvider === 'gonka' && config.competitionMode) {
    throw createGonkaError('competition_config_invalid', 'Gonka competition provider configuration is incomplete.', { stage: 'provider_initialization' });
  }
  if (config.modelProvider === 'gonka') warnings.push('Gonka model provider was requested but configuration is incomplete; falling back to mock model provider.');
  return new MockModelProvider(config);
}

class GonkaModelProvider {
  constructor(config, warnings) {
    this.config = config;
    this.warnings = warnings;
  }

  async completeJson({ role, messages, model, stage, claimId, stepId, signal }) {
    const selectedModel = model || this.selectModel(role);
    const primaryStepId = stepId || createStepId();
    const metadata = { role, stage: stage || stageForRole(role), claimId: claimId || null, model: selectedModel };
    try {
      const primary = await this.requestJson({ ...metadata, messages, temperature: 0.1, stepId: primaryStepId, signal });
      try {
        return { json: parseModelJson(primary.raw), raw: primary.raw, trace: primary.trace, traces: [primary.trace] };
      } catch (parseError) {
        const repair = await this.requestJson({
          role: 'json_repair', stage: metadata.stage, claimId: metadata.claimId, model: selectedModel,
          messages: [...messages.slice(0, 1), { role: 'user', content: repairJsonPrompt(primary.raw) }],
          temperature: 0, stepId: createStepId(), parentStepId: primaryStepId, signal,
        });
        this.warnings.push(`Gonka ${role} output needed JSON repair.`);
        primary.trace.repaired = true;
        return { json: parseModelJson(repair.raw), raw: primary.raw, trace: primary.trace, traces: [primary.trace, repair.trace] };
      }
    } catch (error) {
      this.warnings.push(`Gonka ${role} call failed: ${error.message}`);
      if (this.config.competitionMode) {
        if (!error.code) error.code = 'gonka_model_call_failed';
        error.stage = metadata.stage;
        error.role = role;
        error.model = selectedModel;
        throw error;
      }
      const fallback = mockJsonForRole(role, messages);
      const raw = JSON.stringify(fallback);
      const trace = this.trace({ ...metadata, stepId: primaryStepId, inputHash: hashObject({ role, messages, model: selectedModel, provider: 'gonka' }), raw, fallback: true, startedAt: Date.now(), fallbackReason: error.message, callStatus: error.name === 'AbortError' ? 'timeout' : 'failed', errorType: classifyFetchError(error), timeoutMs: this.config.modelRequestTimeoutMs });
      return { json: fallback, raw, trace, traces: [trace] };
    }
  }

  async requestJson(request) {
    const maxRetries = Math.max(0, Math.round(this.config.gonka.maxRetries ?? 3));
    const retryBaseMs = Math.max(100, Math.round(this.config.gonka.retryBaseMs ?? 5_000));
    const retryAttempts = [];

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        const result = await this.requestJsonOnce(request);
        result.trace.attemptCount = attempt + 1;
        result.trace.retryAttempts = retryAttempts;
        return result;
      } catch (error) {
        if (attempt >= maxRetries || !isRetryableGonkaError(error)) throw error;
        retryAttempts.push({
          attempt: attempt + 1,
          code: error.code,
          httpStatus: error.httpStatus,
          requestId: error.requestId,
          message: String(error.message || error).slice(0, 200),
        });
        await delay(resolveRetryDelayMs(error, retryBaseMs, attempt));
      }
    }
    throw createGonkaError('gonka_model_call_failed', 'Gonka request retry loop exhausted.');
  }

  async requestJsonOnce({ role, stage, claimId, model, messages, temperature, stepId, parentStepId, signal }) {
    const startedAt = Date.now();
    const inputHash = hashObject({ role, messages, model, provider: 'gonka' });
    try {
      const response = await fetchWithTimeout(this.resolveEndpoint(), {
        method: 'POST', timeoutMs: this.config.modelRequestTimeoutMs, signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.config.gonka.apiKey}` },
        body: JSON.stringify(buildChatCompletionBody({ model, messages, temperature })),
      });
      const responseText = await response.text();
      let payload;
      try {
        payload = JSON.parse(responseText);
      } catch (parseError) {
        if (response.ok) throw parseError;
        throw createGonkaError('gonka_model_call_failed', `Gonka request failed: HTTP ${response.status} returned a non-JSON response.`, {
          stage, role, model, httpStatus: response.status,
          retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after')),
          requestId: extractRequestId(response).requestId,
        });
      }
      const requestIdentity = extractRequestId(response, payload);
      if (!response.ok) {
        throw createGonkaError('gonka_model_call_failed', payload.error?.message || `Gonka request failed: ${response.status}`, {
          stage, role, model, httpStatus: response.status,
          retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after')),
          requestId: requestIdentity.requestId,
        });
      }
      const raw = stripThinking(payload.choices?.[0]?.message?.content || JSON.stringify(payload));
      return {
        raw,
        trace: this.trace({ role, stage, claimId, model, stepId, parentStepId, requestId: requestIdentity.requestId, requestIdSource: requestIdentity.source, responseId: payload.id, shardId: response.headers.get('x-devshard-id') || undefined, usage: normalizeUsage(payload.usage), inputHash, raw, startedAt }),
      };
    } catch (error) {
      if (!error.code) Object.assign(error, { code: 'gonka_model_call_failed', stage, role, model });
      throw error;
    }
  }

  selectModel(role) {
    if (role === 'claim_extractor' || role === 'information_screener') return this.config.gonka.modelClaim || this.config.gonka.defaultModel;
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

  trace({ role, stage, claimId, model, stepId, parentStepId, requestId, requestIdSource, responseId, shardId, usage, inputHash, raw, fallback = false, repaired = false, startedAt, fallbackReason, callStatus, errorType, timeoutMs }) {
    return {
      stepId: stepId || createStepId(), parentStepId, stage: stage || stageForRole(role), claimId: claimId || null,
      role, provider: 'gonka', model, requestId, requestIdSource, responseId, shardId,
      requestIdUnavailable: !requestId, fallback, fallbackReason,
      callStatus: callStatus || (fallback ? 'failed' : 'ok'), errorType, timeoutMs, repaired,
      usage: usage || { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      inputHash, outputHash: hashObject(raw), latencyMs: Math.max(0, Date.now() - startedAt), createdAt: new Date().toISOString(),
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
    const input = lastMessage.match(/Input:\n([\s\S]*?)(?:\n\nRequirements:|$)/)?.[1]?.trim() || lastMessage;
    const clauses = input.split(/[。.!?！？；;\n]/).map((item) => item.trim()).filter(Boolean);
    return {
      claims: clauses.slice(0, 3).map((text, index) => ({
        text,
        category: detectCategory(text),
        importance: index === 0 ? 'high' : 'medium',
      })),
    };
  }
  if (role === 'information_screener') {
    const candidateSection = lastMessage.split('\n\nCandidates:\n').at(-1) || '';
    const candidateIds = [...candidateSection.matchAll(/"candidateId":\s*"([^"]+)"/g)].map((match) => match[1]);
    const maxSelections = Number(lastMessage.match(/"maxSelections":\s*(\d+)/)?.[1] || 0);
    const selectedIds = [...new Set(candidateIds)].slice(0, maxSelections);
    return {
      selected: selectedIds.map((candidateId) => ({
        candidateId,
        relation: 'support',
        relevanceScore: 0.9,
        confidence: 0.85,
        reason: 'Mock information screening selected a direct candidate for deterministic testing.',
      })),
      rejected: [...new Set(candidateIds)].filter((candidateId) => !selectedIds.includes(candidateId)).map((candidateId) => ({
        candidateId,
        reason: 'Candidate exceeded the deterministic mock selection limit.',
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

function extractRequestId(response, payload = {}) {
  const headerCandidates = [
    ['x-request-id', response.headers.get('x-request-id')],
    ['request-id', response.headers.get('request-id')],
    ['x-gonka-request-id', response.headers.get('x-gonka-request-id')],
  ];
  const header = headerCandidates.find(([, value]) => value);
  if (header) return { requestId: header[1], source: `response_header:${header[0]}` };
  const bodyCandidates = [
    ['request_id', payload.request_id],
    ['requestId', payload.requestId],
    ['gonka_request_id', payload.gonka_request_id],
  ];
  const body = bodyCandidates.find(([, value]) => typeof value === 'string' && value);
  return body ? { requestId: body[1], source: `response_body:${body[0]}` } : { requestId: undefined, source: undefined };
}

function isRetryableGonkaError(error) {
  return error?.httpStatus === 429
    || (error?.httpStatus >= 500 && error?.httpStatus <= 599)
    || /rate limit|too many concurrent requests/i.test(String(error?.message || ''));
}

function resolveRetryDelayMs(error, baseMs, attempt) {
  if (Number.isFinite(error?.retryAfterMs) && error.retryAfterMs > 0) return Math.min(60_000, error.retryAfterMs);
  return Math.min(30_000, baseMs * (2 ** attempt));
}

function parseRetryAfterMs(value) {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1_000));
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - Date.now()) : undefined;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createStepId() {
  return `step_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function stageForRole(role) {
  if (role === 'claim_extractor') return 'extract_claims';
  if (role === 'information_screener') return 'information_screening';
  if (role === 'verifier_a' || role === 'verifier_b' || role === 'challenger') return 'verifier_and_challenge';
  if (role === 'rebutter') return 'rebuttals';
  if (role.startsWith('v3_severity')) return 'severity';
  if (role.startsWith('v3_final_aggregator')) return 'final_aggregation';
  if (role.startsWith('v3_')) return 'v3_challenge_jury';
  return 'model_reasoning';
}

function createGonkaError(code, message, details = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, details);
  return error;
}

function normalizeUsage(usage = {}) {
  return {
    promptTokens: usage.prompt_tokens ?? usage.promptTokens ?? 0,
    completionTokens: usage.completion_tokens ?? usage.completionTokens ?? 0,
    totalTokens: usage.total_tokens ?? usage.totalTokens ?? 0,
  };
}

function buildChatCompletionBody({ model, messages, temperature }) {
  const body = { model, messages, response_format: { type: 'json_object' } };
  if (/kimi[-_]?k2\.6/i.test(String(model))) {
    return {
      ...body,
      max_tokens: 8192,
      thinking: { type: 'disabled' },
      chat_template_kwargs: { thinking: false },
    };
  }
  return { ...body, temperature };
}

function detectCategory(text) {
  if (/\d|万|亿|%|美元|人民币/.test(text)) return 'number';
  if (/表示|称|说|引用|引述/.test(text)) return 'quote';
  if (/导致|造成|因为|由于/.test(text)) return 'causal';
  if (/团队|机构|公司|项目|人物/.test(text)) return 'identity';
  return 'event';
}
