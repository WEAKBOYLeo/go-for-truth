import { hashObject } from '../audit/hash.js';
import { parseModelJson, repairJsonPrompt } from './parseModelJson.js';
import { canUsePiModels, PiModelProvider } from './piModelProvider.js';

export function createModelProvider(config, warnings = []) {
  if (config.useMocks) return new MockModelProvider(config);
  if (canUsePiModels(config)) return new PiModelProvider(config, warnings);
  const hasGonka = config.gonka.baseUrl && config.gonka.apiKey && config.gonka.defaultModel;
  if (!hasGonka) return new MockModelProvider(config);
  return new GonkaModelProvider(config, warnings);
}

class GonkaModelProvider {
  constructor(config, warnings) {
    this.config = config;
    this.warnings = warnings;
  }

  async completeJson({ role, messages, model }) {
    const selectedModel = model || this.selectModel(role);
    const inputHash = hashObject({ role, messages, model: selectedModel });
    const endpoint = this.resolveEndpoint();
    let raw = '';
    let requestId;

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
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
      const payload = await response.json();
      raw = payload.choices?.[0]?.message?.content || JSON.stringify(payload);
      if (!response.ok) throw new Error(payload.error?.message || `Gonka request failed: ${response.status}`);
      const { json, repaired } = await this.parseOrRepairJson({ role, messages, model: selectedModel, raw });
      return { json, raw, trace: this.trace(role, selectedModel, requestId, inputHash, raw, false, repaired) };
    } catch (error) {
      this.warnings.push(`Gonka ${role} call failed: ${error.message}`);
      const fallback = mockJsonForRole(role);
      raw = JSON.stringify(fallback);
      return { json: fallback, raw, trace: this.trace(role, selectedModel, requestId, inputHash, raw, true) };
    }
  }

  async parseOrRepairJson({ role, messages, model, raw }) {
    try {
      return { json: parseModelJson(raw), repaired: false };
    } catch (parseError) {
      const response = await fetch(this.resolveEndpoint(), {
        method: 'POST',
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
      const repairedRaw = payload.choices?.[0]?.message?.content || JSON.stringify(payload);
      if (!response.ok) throw parseError;
      this.warnings.push(`Gonka ${role} output needed JSON repair.`);
      return { json: parseModelJson(repairedRaw), repaired: true };
    }
  }

  selectModel(role) {
    if (role === 'challenger') return this.config.gonka.modelA || this.config.gonka.defaultModel;
    if (role === 'rebutter') return this.config.gonka.modelB || this.config.gonka.defaultModel;
    if (role === 'aggregator') return this.config.gonka.modelC || this.config.gonka.defaultModel;
    return this.config.gonka.defaultModel;
  }

  resolveEndpoint() {
    const base = this.config.gonka.baseUrl.replace(/\/$/, '');
    return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  }

  trace(role, model, requestId, inputHash, raw, fallback = false, repaired = false) {
    return {
      role,
      model,
      requestId,
      requestIdUnavailable: !requestId,
      fallback,
      repaired,
      inputHash,
      outputHash: hashObject(raw),
      createdAt: new Date().toISOString(),
    };
  }
}

class MockModelProvider {
  constructor(config) {
    this.config = config;
  }

  async completeJson({ role, messages, model = 'mock-gonka-model' }) {
    const json = mockJsonForRole(role, messages);
    const raw = JSON.stringify(json);
    return {
      json,
      raw,
      trace: {
        role,
        model,
        requestId: `mock_${role}_${Date.now().toString(36)}`,
        inputHash: hashObject({ role, messages, model }),
        outputHash: hashObject(raw),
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
  return {
    summary: '该 claim 存在相关证据，但仍有关键证据缺口，需要谨慎解读。',
    whyNotHigher: ['仍存在未解决的来源或上下文质疑。'],
    whyNotLower: ['Evidence Room 中存在与 claim 相关的外部材料。'],
  };
}

function detectCategory(text) {
  if (/\d|万|亿|%|美元|人民币/.test(text)) return 'number';
  if (/表示|称|说|引用|引述/.test(text)) return 'quote';
  if (/导致|造成|因为|由于/.test(text)) return 'causal';
  if (/团队|机构|公司|项目|人物/.test(text)) return 'identity';
  return 'event';
}
