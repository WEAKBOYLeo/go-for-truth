import { getDomain, isLikelyUrl } from '../utils/domain.js';

export async function normalizeInput(commandInput) {
  const warnings = [];
  const fetchedAt = new Date().toISOString();

  if (commandInput.url) {
    const sourceUrl = commandInput.url.trim();
    const sourceDomain = getDomain(sourceUrl);
    let normalizedText = sourceUrl;

    try {
      if (!isLikelyUrl(sourceUrl)) throw new Error('Invalid URL');
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6000);
      const response = await fetch(sourceUrl, { signal: controller.signal, redirect: 'follow' });
      clearTimeout(timeout);
      const html = await response.text();
      const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').trim();
      const description = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1];
      normalizedText = [title, description, sourceUrl].filter(Boolean).join('\n');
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
