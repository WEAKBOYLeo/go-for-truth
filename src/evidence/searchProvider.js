import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getDomain } from '../utils/domain.js';

const execFileAsync = promisify(execFile);

export function createSearchProvider(config, warnings = []) {
  if (config.useMocks) return new MockSearchProvider();
  if (config.searchProvider === 'api') return config.tavilyApiKey ? new TavilyApiSearchProvider(config.tavilyApiKey, warnings) : new MockSearchProvider();
  if (config.searchProvider === 'cli') return new TavilyCliSearchProvider(config.tavilyCommand, warnings);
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

class AutoSearchProvider {
  constructor(config, warnings) {
    this.cli = new TavilyCliSearchProvider(config.tavilyCommand, warnings);
    this.api = config.tavilyApiKey ? new TavilyApiSearchProvider(config.tavilyApiKey, warnings) : null;
    this.mock = new MockSearchProvider();
    this.warnings = warnings;
  }

  async search(query, options = {}) {
    const cliResults = await this.cli.search(query, options);
    if (cliResults.length > 0) return cliResults;

    if (this.api) {
      const apiResults = await this.api.search(query, options);
      if (apiResults.length > 0) return apiResults;
    }

    this.warnings.push(`Falling back to mock search results for query "${query}".`);
    return this.mock.search(query, options);
  }
}

class TavilyCliSearchProvider {
  constructor(command = 'tavily', warnings) {
    this.command = command || 'tavily';
    this.warnings = warnings;
  }

  async search(query, options = {}) {
    try {
      const args = ['search', query, '--json', '--max-results', String(options.maxResults || 5)];
      if (options.topic) args.push('--topic', options.topic);
      if (options.timeRange) args.push('--time-range', options.timeRange);

      const { stdout } = await execFileAsync(this.command, args, {
        encoding: 'utf8',
        timeout: 30_000,
        maxBuffer: 1024 * 1024,
      });
      const payload = JSON.parse(stdout);
      return normalizeTavilyResults(payload.results || []);
    } catch (error) {
      const message = error.stderr || error.message || String(error);
      this.warnings.push(`Local Tavily CLI search failed for query "${query}": ${String(message).slice(0, 300)}`);
      return [];
    }
  }
}

class TavilyApiSearchProvider {
  constructor(apiKey, warnings) {
    this.apiKey = apiKey;
    this.warnings = warnings;
  }

  async search(query, options = {}) {
    try {
      const response = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          api_key: this.apiKey,
          query,
          max_results: options.maxResults || 5,
          search_depth: 'basic',
          include_answer: false,
          include_raw_content: false,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || `Tavily request failed: ${response.status}`);
      return normalizeTavilyResults(payload.results || []);
    } catch (error) {
      this.warnings.push(`Tavily API search failed for query "${query}": ${error.message}`);
      return [];
    }
  }
}

class MockSearchProvider {
  async search(query) {
    const now = new Date().toISOString();
    const encoded = encodeURIComponent(query.toLowerCase().replace(/\s+/g, '-').slice(0, 60));
    return [
      {
        title: `Official context for ${query}`,
        url: `https://official.example.org/${encoded}`,
        domain: 'official.example.org',
        snippet: `A mock official source containing relevant context about: ${query}`,
        retrievedAt: now,
      },
      {
        title: `Independent reporting on ${query}`,
        url: `https://news.example.com/${encoded}`,
        domain: 'news.example.com',
        snippet: `A mock independent media result discussing the claim and related timeline: ${query}`,
        retrievedAt: now,
      },
      {
        title: `Background analysis for ${query}`,
        url: `https://research.example.net/${encoded}`,
        domain: 'research.example.net',
        snippet: `A mock background source that helps evaluate evidence gaps and uncertainty: ${query}`,
        retrievedAt: now,
      },
    ];
  }
}

function normalizeTavilyResults(results) {
  const retrievedAt = new Date().toISOString();
  return results.map((result) => ({
    title: result.title || result.url || 'Untitled result',
    url: result.url,
    domain: getDomain(result.url),
    snippet: result.content || result.snippet || '',
    publishedAt: result.published_date || result.publishedAt,
    retrievedAt,
  })).filter((result) => result.url);
}
