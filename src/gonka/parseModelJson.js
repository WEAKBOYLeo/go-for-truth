export function parseModelJson(raw) {
  if (raw && typeof raw === 'object') return raw;
  const text = stripThinking(String(raw || '')).trim();
  if (!text) throw new Error('Empty model output');

  const candidates = buildJsonCandidates(text);
  const errors = [];
  for (const candidate of candidates) {
    for (const repaired of buildRepairCandidates(candidate)) {
      try {
        return JSON.parse(repaired);
      } catch (error) {
        errors.push(error.message);
      }
    }
  }

  throw new Error(`Unable to parse model JSON: ${errors[0] || 'no JSON candidate found'}`);
}

export function stripThinking(raw) {
  return String(raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^\s*(?:reasoning|analysis)\s*:\s*[\s\S]*?(?=\{)/i, '')
    .trim();
}

export function repairJsonPrompt(raw) {
  return `Repair the following model output into valid JSON only. Preserve the intended fields and values. Do not add markdown or explanation. Remove any <think> or reasoning prose before parsing.\n\n${raw}`;
}

function buildJsonCandidates(text) {
  const candidates = [];
  const fencedMatches = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  for (const match of fencedMatches) candidates.push(match[1].trim());

  const objectCandidate = extractBalancedCandidate(text, '{', '}');
  if (objectCandidate) candidates.push(objectCandidate);

  const arrayCandidate = extractBalancedCandidate(text, '[', ']');
  if (arrayCandidate) candidates.push(arrayCandidate);

  candidates.push(text);
  return [...new Set(candidates.filter(Boolean))];
}

function buildRepairCandidates(candidate) {
  const trimmed = stripThinking(candidate).trim();
  const withoutComments = trimmed
    .replace(/\/\/.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const withoutTrailingCommas = withoutComments.replace(/,\s*([}\]])/g, '$1');
  const normalizedQuotes = withoutTrailingCommas
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'");
  const balanced = balanceJsonDelimiters(normalizedQuotes);
  return [...new Set([trimmed, withoutComments, withoutTrailingCommas, normalizedQuotes, balanced])];
}

function extractBalancedCandidate(text, open, close) {
  const start = text.indexOf(open);
  if (start < 0) return '';

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (char === open) depth += 1;
    if (char === close) depth -= 1;
    if (depth === 0) return text.slice(start, index + 1);
  }

  return text.slice(start);
}

function balanceJsonDelimiters(value) {
  const openBraces = (value.match(/{/g) || []).length;
  const closeBraces = (value.match(/}/g) || []).length;
  const openBrackets = (value.match(/\[/g) || []).length;
  const closeBrackets = (value.match(/]/g) || []).length;
  return `${value}${']'.repeat(Math.max(0, openBrackets - closeBrackets))}${'}'.repeat(Math.max(0, openBraces - closeBraces))}`;
}
