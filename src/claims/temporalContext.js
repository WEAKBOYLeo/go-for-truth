const CLAIM_TYPES = new Set(['current_news', 'factual']);

const TEMPORAL_PATTERNS = [
  ['今天', /今天|今日|today/i],
  ['昨天', /昨天|昨日|yesterday/i],
  ['本周', /本周|这周|this\s+week/i],
  ['本月', /本月|这个月|this\s+month/i],
  ['今年', /今年|this\s+year/i],
  ['最近', /最近|近期|recently|recent\b/i],
  ['刚刚', /刚刚|刚发生|just\s+(?:happened|occurred)|moments?\s+ago/i],
  ['目前', /目前|当前|截至现在|currently|as\s+of\s+now/i],
];

export function enrichClaimTemporalContext(claim = {}, referenceTime = new Date().toISOString()) {
  const referenceDate = normalizeReferenceDate(referenceTime);
  const temporalExpression = normalizeTemporalExpression(claim.temporalExpression) || detectTemporalExpression(claim.text);
  const inferredType = claim.claimMode === 'current_event' || temporalExpression ? 'current_news' : 'factual';
  const claimType = CLAIM_TYPES.has(claim.claimType) ? claim.claimType : inferredType;
  const effectiveType = temporalExpression ? 'current_news' : claimType;

  return {
    ...claim,
    claimType: effectiveType,
    claimMode: effectiveType === 'current_news'
      ? 'current_event'
      : claim.claimMode === 'scientific_fact' ? 'scientific_fact' : 'stable_fact',
    temporalExpression: temporalExpression || null,
    referenceTime: effectiveType === 'current_news' ? referenceDate.toISOString() : null,
    resolvedTimeRange: effectiveType === 'current_news'
      ? resolveTimeRange(temporalExpression, referenceDate)
      : null,
  };
}

export function detectTemporalExpression(text = '') {
  const value = String(text);
  return TEMPORAL_PATTERNS.find(([, pattern]) => pattern.test(value))?.[0] || null;
}

export function resolveTimeRange(expression, referenceTime) {
  const referenceDate = normalizeReferenceDate(referenceTime);
  const end = referenceDate.toISOString();
  const dayStart = startOfUtcDay(referenceDate);

  if (expression === '今天') return range(dayStart, referenceDate, 'utc_calendar_day');
  if (expression === '昨天') {
    const start = addUtcDays(dayStart, -1);
    return range(start, new Date(dayStart.getTime() - 1), 'previous_utc_calendar_day');
  }
  if (expression === '本周') {
    const weekday = dayStart.getUTCDay() || 7;
    return range(addUtcDays(dayStart, 1 - weekday), referenceDate, 'utc_week_to_date');
  }
  if (expression === '本月') return range(new Date(Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), 1)), referenceDate, 'utc_month_to_date');
  if (expression === '今年') return range(new Date(Date.UTC(referenceDate.getUTCFullYear(), 0, 1)), referenceDate, 'utc_year_to_date');
  if (expression === '刚刚') return range(addUtcDays(referenceDate, -7), referenceDate, 'rolling_7_days');
  if (expression === '最近') return range(addUtcDays(referenceDate, -30), referenceDate, 'rolling_30_days');
  return { start: null, end, basis: 'as_of_reference_time' };
}

function normalizeTemporalExpression(value) {
  const normalized = String(value || '').trim();
  if (!normalized) return null;
  return TEMPORAL_PATTERNS.find(([label, pattern]) => label === normalized || pattern.test(normalized))?.[0] || null;
}

function normalizeReferenceDate(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError(`Invalid verification reference time: ${value}`);
  return date;
}

function startOfUtcDay(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function addUtcDays(date, days) {
  return new Date(date.getTime() + days * 86_400_000);
}

function range(start, end, basis) {
  return { start: start.toISOString(), end: end.toISOString(), basis };
}
