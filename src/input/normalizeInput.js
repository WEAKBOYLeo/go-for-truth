import { execFile } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import { getDomain, isLikelyUrl } from '../utils/domain.js';
import { fetchWithTimeout } from '../utils/fetchWithTimeout.js';

const execFileAsync = promisify(execFile);
const ALLOWED_CONTENT_TYPES = ['text/html', 'text/plain', 'application/xhtml+xml'];

export async function normalizeInput(commandInput, config = {}) {
  const warnings = [];
  const fetchedAt = new Date().toISOString();

  if (commandInput.url) {
    const sourceUrl = commandInput.url.trim();
    const sourceDomain = getDomain(sourceUrl);
    let normalizedText = sourceUrl;
    let extraction = null;

    try {
      if (!isLikelyUrl(sourceUrl)) throw new Error('Invalid URL');
      if (!config.enableUrlFetch) throw new Error('URL fetch disabled by default for local demo stability; set GTA_ENABLE_URL_FETCH=1 to enable guarded fetching.');
      const extracted = await extractUrlText(sourceUrl, config, warnings);
      if (!extracted.content?.trim()) throw new Error('Extracted page content is empty.');
      normalizedText = [extracted.title, extracted.content].filter(Boolean).join('\n').slice(0, 24_000);
      extraction = { method: extracted.method, title: extracted.title || '', fetchedAt, contentLength: normalizedText.length };
    } catch (error) {
      if (config.competitionMode) {
        error.code = 'url_content_extraction_failed';
        error.stage = 'normalize_input';
        throw error;
      }
      warnings.push(`URL content fetch skipped; continuing with URL metadata only: ${error.message}`);
    }

    return {
      inputType: 'url', rawInput: sourceUrl, normalizedText, sourceUrl, sourceDomain, fetchedAt,
      pageTitle: extraction?.title || '', extractionMethod: extraction?.method || 'metadata_only', extraction,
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
  await assertPublicHttpUrl(sourceUrl);
  if (!config.useMocks && config.tavilyApiKey) {
    const apiResult = await extractWithTavilyApi(sourceUrl, config, warnings);
    if (apiResult.content) return apiResult;
  }
  if (!config.useMocks && config.searchProvider !== 'api') {
    const cliResult = await extractWithTavilyCli(sourceUrl, config.tavilyCommand || 'tavily', warnings);
    if (cliResult.content) return cliResult;
  }
  return extractWithFetch(sourceUrl, config);
}

async function extractWithTavilyApi(sourceUrl, config, warnings) {
  try {
    const response = await fetchWithTimeout('https://api.tavily.com/extract', {
      method: 'POST', timeoutMs: Math.max(10_000, config.urlFetchTimeoutMs || 8_000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ api_key: config.tavilyApiKey, urls: [sourceUrl], extract_depth: 'advanced', format: 'markdown' }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.detail || payload.error || `HTTP ${response.status}`);
    const result = payload.results?.[0];
    if (!result) return {};
    return { title: result.title || '', content: stripMarkdownNoise(result.raw_content || result.content || '').slice(0, 24_000), method: 'tavily_api' };
  } catch (error) {
    pushWarningOnce(warnings, `Tavily API extract failed for URL input: ${String(error.message || error).slice(0, 300)}`);
    return {};
  }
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
      method: 'tavily_cli',
    };
  } catch (error) {
    const message = error.stderr || error.message || String(error);
    pushWarningOnce(warnings, `Local Tavily extract failed for URL input: ${String(message).slice(0, 300)}`);
    return {};
  }
}

async function extractWithFetch(sourceUrl, config) {
  let currentUrl = sourceUrl;
  const maxRedirects = Math.max(0, Number(config.urlFetchMaxRedirects ?? 2));
  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount += 1) {
    await assertPublicHttpUrl(currentUrl);
    const response = await fetchWithTimeout(currentUrl, {
      timeoutMs: config.urlFetchTimeoutMs || 8_000,
      redirect: 'manual',
      headers: { accept: 'text/html,text/plain,application/xhtml+xml;q=0.9,*/*;q=0.1' },
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`Redirect without Location header: ${response.status}`);
      if (redirectCount === maxRedirects) throw new Error(`Too many redirects (>${maxRedirects})`);
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (!response.ok) throw new Error(`URL fetch failed: HTTP ${response.status}`);
    const contentType = response.headers.get('content-type') || '';
    if (!ALLOWED_CONTENT_TYPES.some((type) => contentType.toLowerCase().includes(type))) {
      throw new Error(`Unsupported content-type: ${contentType || 'unknown'}`);
    }
    const contentLength = Number(response.headers.get('content-length'));
    const maxBytes = Math.max(64_000, Number(config.urlFetchMaxBytes || 1_500_000));
    if (Number.isFinite(contentLength) && contentLength > maxBytes) throw new Error(`Response too large: ${contentLength} bytes`);

    const html = await readLimitedText(response, maxBytes);
    const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').trim();
    const description = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1];
    const articleText = htmlToText(html).slice(0, 20_000);
    return {
      title,
      content: [description, articleText].filter(Boolean).join('\n'),
      method: 'guarded_http_fetch',
    };
  }
  throw new Error('URL fetch failed after redirects');
}

async function readLimitedText(response, maxBytes) {
  if (!response.body?.getReader) return (await response.text()).slice(0, maxBytes);
  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      throw new Error(`Response exceeded max bytes: ${maxBytes}`);
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

async function assertPublicHttpUrl(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`Unsupported protocol: ${url.protocol}`);
  const hostname = url.hostname.toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) throw new Error('Localhost URLs are disabled.');
  if (isPrivateIp(hostname)) throw new Error(`Private IP URLs are disabled: ${hostname}`);
  try {
    const records = await lookup(hostname, { all: true, verbatim: false });
    for (const record of records) if (isPrivateIp(record.address)) throw new Error(`URL resolves to private IP: ${record.address}`);
  } catch (error) {
    if (/private IP/i.test(error.message)) throw error;
    throw new Error(`DNS lookup failed: ${error.message}`);
  }
}

export function isPrivateIp(value) {
  const normalized = String(value || '').trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const ipVersion = isIP(normalized);
  if (!ipVersion) return false;
  if (ipVersion === 6) {
    const mappedIpv4 = ipv4FromMappedIpv6(normalized);
    if (mappedIpv4) return isPrivateIp(mappedIpv4);
    return normalized === '::1'
      || normalized === '::'
      || /^f[cd]/.test(normalized)
      || /^fe[89ab]/.test(normalized)
      || /^ff/.test(normalized)
      || normalized === '0:0:0:0:0:0:0:1'
      || normalized.startsWith('2001:db8:');
  }
  const parts = normalized.split('.').map(Number);
  const [a, b, c] = parts;
  return a === 10
    || a === 127
    || a === 0
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 169 && b === 254)
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 198 && (b === 18 || b === 19))
    || (a === 192 && b === 0 && (c === 0 || c === 2))
    || (a === 192 && b === 88 && c === 99)
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113)
    || a >= 224;
}

function ipv4FromMappedIpv6(value) {
  const dotted = value.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (dotted && isIP(dotted) === 4) return dotted;
  const hexadecimal = value.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!hexadecimal) return null;
  const high = Number.parseInt(hexadecimal[1], 16);
  const low = Number.parseInt(hexadecimal[2], 16);
  return `${high >>> 8}.${high & 0xff}.${low >>> 8}.${low & 0xff}`;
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
  if (Array.isArray(warnings) && !warnings.includes(warning)) warnings.push(warning);
}
