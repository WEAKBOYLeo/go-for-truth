import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getDomain } from '../utils/domain.js';
import { fetchWithTimeout, classifyFetchError } from '../utils/fetchWithTimeout.js';

const execFileAsync = promisify(execFile);

export function createSearchProvider(config, warnings = []) {
  if (config.useMocks) return new MockSearchProvider();
  if (config.searchProvider === 'api') return config.tavilyApiKey ? new TavilyApiSearchProvider(config.tavilyApiKey, warnings, config) : new EmptySearchProvider(warnings, 'Tavily API key is missing.');
  if (config.searchProvider === 'cli') return new TavilyCliSearchProvider(config.tavilyCommand, warnings, config);
  return new AutoSearchProvider(config, warnings);
}

export function buildQueriesForClaim(claim, input) {
  const base = claim.text.replace(/["“”]/g, '').trim();
  const queries = [
    base,
    `${base} official source`,
    `${base} fact check`,
  ];
  if (input.sourceDomain) queries.push(`${base} ${input.sourceDomain}`);
  return [...new Set(queries)].slice(0, 5);
}

export function normalizeSearchResponse(response, fallbackProvider = 'unknown') {
  if (Array.isArray(response)) {
    return {
      status: response.length > 0 ? 'ok' : 'empty',
      provider: fallbackProvider,
      results: response,
      resultCount: response.length,
    };
  }
  const results = Array.isArray(response?.results) ? response.results : [];
  return {
    status: response?.status || (results.length > 0 ? 'ok' : 'empty'),
    provider: response?.provider || fallbackProvider,
    results,
    resultCount: response?.resultCount ?? results.length,
    errorType: response?.errorType,
    errorMessage: response?.errorMessage,
    latencyMs: response?.latencyMs,
    attempts: response?.attempts,
  };
}

class AutoSearchProvider {
  constructor(config, warnings) {
    this.cli = new TavilyCliSearchProvider(config.tavilyCommand, warnings, config);
    this.api = config.tavilyApiKey ? new TavilyApiSearchProvider(config.tavilyApiKey, warnings, config) : null;
    this.warnings = warnings;
  }

  async search(query, options = {}) {
    const attempts = [];

    if (this.api) {
      const apiResponse = normalizeSearchResponse(await this.api.search(query, options), 'tavily_api');
      attempts.push(stripResults(apiResponse));
      if (apiResponse.results.length > 0) return { ...apiResponse, provider: 'tavily_api', attempts };
    }

    const cliResponse = normalizeSearchResponse(await this.cli.search(query, options), 'tavily_cli');
    attempts.push(stripResults(cliResponse));
    if (cliResponse.results.length > 0) return { ...cliResponse, provider: 'tavily_cli', attempts };

    const failedAttempts = attempts.filter((attempt) => attempt.status === 'failed');
    if (failedAttempts.length === attempts.length) {
      const lastFailure = failedAttempts.at(-1) || {};
      return { status: 'failed', provider: 'auto', results: [], resultCount: 0, errorType: lastFailure.errorType, errorMessage: lastFailure.errorMessage, attempts };
    }
    return { status: 'empty', provider: 'auto', results: [], resultCount: 0, attempts };
  }
}

class TavilyCliSearchProvider {
  constructor(command = 'tavily', warnings, config = {}) {
    this.command = command || 'tavily';
    this.warnings = warnings;
    this.timeoutMs = config.searchTimeoutMs || 30_000;
    this.apiKey = config.tavilyApiKey || process.env.TAVILY_API_KEY || '';
  }

  async search(query, options = {}) {
    const startedAt = Date.now();
    try {
      const args = ['search', query, '--json', '--max-results', String(options.maxResults || 5)];
      if (options.searchDepth) args.push('--depth', options.searchDepth);
      if (options.topic) args.push('--topic', options.topic);
      if (options.timeRange) args.push('--time-range', options.timeRange);
      if (options.includeDomains?.length) args.push('--include-domains', options.includeDomains.join(','));
      if (options.excludeDomains?.length) args.push('--exclude-domains', options.excludeDomains.join(','));
      if (options.chunksPerSource) args.push('--chunks-per-source', String(options.chunksPerSource));

      const { stdout } = await execFileAsync(this.command, args, {
        encoding: 'utf8',
        timeout: this.timeoutMs,
        maxBuffer: 1024 * 1024,
        env: this.apiKey ? { ...process.env, TAVILY_API_KEY: this.apiKey } : process.env,
      });
      const payload = JSON.parse(stdout);
      if (payload.error) throw new Error(payload.error);
      const results = normalizeTavilyResults(payload.results || []);
      return {
        status: results.length ? 'ok' : 'empty',
        provider: 'tavily_cli',
        results,
        resultCount: results.length,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      return searchFailure('tavily_cli', error, startedAt);
    }
  }
}

class TavilyApiSearchProvider {
  constructor(apiKey, warnings, config = {}) {
    this.apiKey = apiKey;
    this.warnings = warnings;
    this.timeoutMs = config.searchTimeoutMs || 30_000;
    this.curlCommand = process.env.CURL_COMMAND || 'curl';
    this.transport = process.env.GTA_TAVILY_API_TRANSPORT || 'curl';
  }

  async search(query, options = {}) {
    const startedAt = Date.now();
    const payload = {
      api_key: this.apiKey,
      query,
      max_results: options.maxResults || 5,
      search_depth: options.searchDepth || 'basic',
      include_answer: false,
      include_raw_content: false,
    };
    if (options.topic) payload.topic = options.topic;
    if (options.timeRange) payload.time_range = options.timeRange;
    if (options.includeDomains?.length) payload.include_domains = options.includeDomains;
    if (options.excludeDomains?.length) payload.exclude_domains = options.excludeDomains;
    if (options.chunksPerSource) payload.chunks_per_source = options.chunksPerSource;
    if (this.transport === 'curl') {
      const curlResponse = await this.searchWithCurl(payload, startedAt);
      if (curlResponse) return curlResponse;
      return searchFailure('tavily_api_curl', new Error('curl Tavily search failed or timed out'), startedAt);
    }

    try {
      const response = await fetchWithTimeout('https://api.tavily.com/search', {
        method: 'POST',
        timeoutMs: this.timeoutMs,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const responsePayload = await response.json();
      if (!response.ok || responsePayload.error) throw new Error(responsePayload.error || `Tavily request failed: ${response.status}`);
      return normalizeTavilyPayload(responsePayload, 'tavily_api', startedAt);
    } catch (fetchError) {
      const curlResponse = await this.searchWithCurl(payload, startedAt, fetchError);
      if (curlResponse) return curlResponse;
      return searchFailure('tavily_api', fetchError, startedAt);
    }
  }

  async searchWithCurl(payload, startedAt, fetchError) {
    try {
      const { stdout } = await execFileAsync(this.curlCommand, [
        '-sS',
        '--max-time', String(Math.max(5, Math.ceil(this.timeoutMs / 1000))),
        '--noproxy', process.env.GTA_TAVILY_CURL_NO_PROXY ?? '*',
        'https://api.tavily.com/search',
        '-H', 'content-type: application/json',
        '-d', JSON.stringify(payload),
      ], {
        encoding: 'utf8',
        timeout: this.timeoutMs + 2_000,
        maxBuffer: 2 * 1024 * 1024,
      });
      const responsePayload = JSON.parse(stdout);
      if (responsePayload.error) throw new Error(responsePayload.error);
      if (fetchError && !this._warnedFetchFallback) {
        this.warnings.push(`Tavily fetch failed (${fetchError.message}); used curl fallback for real search.`);
        this._warnedFetchFallback = true;
      }
      return normalizeTavilyPayload(responsePayload, 'tavily_api_curl', startedAt);
    } catch {
      return null;
    }
  }
}

class EmptySearchProvider {
  constructor(warnings, reason) {
    this.warnings = warnings;
    this.reason = reason;
    this.warned = false;
  }

  async search() {
    if (!this.warned) {
      this.warnings.push(this.reason);
      this.warned = true;
    }
    return { status: 'failed', provider: 'empty', results: [], resultCount: 0, errorType: 'configuration', errorMessage: this.reason };
  }
}

class MockSearchProvider {
  async search(query) {
    const now = new Date().toISOString();
    const encoded = encodeURIComponent(query.toLowerCase().replace(/\s+/g, '-').slice(0, 60));
    const results = [
      {
        title: `Official context for ${query}`,
        url: `https://official.example.org/${encoded}`,
        domain: 'official.example.org',
        snippet: `A mock official source containing relevant context about: ${query}`,
        retrievedAt: now,
        score: 0.9,
      },
      {
        title: `Independent reporting on ${query}`,
        url: `https://news.example.com/${encoded}`,
        domain: 'news.example.com',
        snippet: `A mock independent media result discussing the claim and related timeline: ${query}`,
        retrievedAt: now,
        score: 0.8,
      },
      {
        title: `Background analysis for ${query}`,
        url: `https://research.example.net/${encoded}`,
        domain: 'research.example.net',
        snippet: `A mock background source that helps evaluate evidence gaps and uncertainty: ${query}`,
        retrievedAt: now,
        score: 0.7,
      },
    ];
    return { status: 'ok', provider: 'mock', results, resultCount: results.length, latencyMs: 0 };
  }
}

function normalizeTavilyPayload(payload, provider, startedAt) {
  const results = normalizeTavilyResults(payload.results || []);
  return {
    status: results.length ? 'ok' : 'empty',
    provider,
    results,
    resultCount: results.length,
    latencyMs: Date.now() - startedAt,
  };
}

function normalizeTavilyResults(results) {
  const retrievedAt = new Date().toISOString();
  return results.map((result) => ({
    title: result.title || result.url || 'Untitled result',
    url: result.url,
    domain: getDomain(result.url),
    snippet: result.content || result.snippet || '',
    publishedAt: result.published_date || result.publishedAt,
    score: result.score,
    retrievedAt,
  })).filter((result) => result.url);
}

function searchFailure(provider, error, startedAt) {
  return {
    status: 'failed',
    provider,
    results: [],
    resultCount: 0,
    errorType: classifyFetchError(error),
    errorMessage: String(error?.stderr || error?.message || error).slice(0, 500),
    latencyMs: Date.now() - startedAt,
  };
}

function stripResults(response) {
  const { results: _results, ...rest } = response;
  return rest;
}
