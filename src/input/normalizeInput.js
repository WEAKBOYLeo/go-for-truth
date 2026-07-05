import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getDomain, isLikelyUrl } from '../utils/domain.js';

const execFileAsync = promisify(execFile);

export async function normalizeInput(commandInput, config = {}) {
  const warnings = [];
  const fetchedAt = new Date().toISOString();

  if (commandInput.url) {
    const sourceUrl = commandInput.url.trim();
    const sourceDomain = getDomain(sourceUrl);
    let normalizedText = sourceUrl;

    try {
      if (!isLikelyUrl(sourceUrl)) throw new Error('Invalid URL');
      const extracted = await extractUrlText(sourceUrl, config, warnings);
      normalizedText = [extracted.title, extracted.content, sourceUrl]
        .filter(Boolean)
        .join('\n')
        .slice(0, 24_000);
    } catch (error) {
      warnings.push(`URL content fetch failed; continuing with URL metadata only: ${error.message}`);
    }

    return {
      inputType: 'url',
      rawInput: sourceUrl,
      normalizedText,
      sourceUrl,
      sourceDomain,
      fetchedAt,
      warnings,
    };
  }

  const rawInput = String(commandInput.text || '').trim();
  return {
    inputType: 'text',
    rawInput,
    normalizedText: rawInput,
    fetchedAt,
    warnings,
  };
}

async function extractUrlText(sourceUrl, config, warnings) {
  if (!config.useMocks && config.searchProvider !== 'api') {
    const cliResult = await extractWithTavilyCli(sourceUrl, config.tavilyCommand || 'tavily', warnings);
    if (cliResult.content) return cliResult;
  }
  return extractWithFetch(sourceUrl);
}

async function extractWithTavilyCli(sourceUrl, command, warnings) {
  try {
    const { stdout } = await execFileAsync(command, ['extract', sourceUrl, '--json', '--format', 'markdown'], {
      encoding: 'utf8',
      timeout: 45_000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const payload = JSON.parse(stdout);
    const result = Array.isArray(payload.results) ? payload.results[0] : payload.result;
    if (!result) return {};
    return {
      title: result.title || '',
      content: stripMarkdownNoise(result.content || result.raw_content || '').slice(0, 24_000),
    };
  } catch (error) {
    const message = error.stderr || error.message || String(error);
    pushWarningOnce(warnings, `Local Tavily extract failed for URL input: ${String(message).slice(0, 300)}`);
    return {};
  }
}

async function extractWithFetch(sourceUrl) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(sourceUrl, { signal: controller.signal, redirect: 'follow' });
    const html = await response.text();
    const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').trim();
    const description = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1];
    const articleText = htmlToText(html).slice(0, 20_000);
    return {
      title,
      content: [description, articleText].filter(Boolean).join('\n'),
    };
  } finally {
    clearTimeout(timeout);
  }
}

function htmlToText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripMarkdownNoise(markdown) {
  return String(markdown)
    .replace(/!\[[^\]]*]\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*]\([^)]*\)/g, (match) => match.replace(/^\[|]\([^)]*\)$/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function pushWarningOnce(warnings, warning) {
  if (!warnings.includes(warning)) warnings.push(warning);
}
