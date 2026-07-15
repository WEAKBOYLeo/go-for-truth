const KNOWN_LOCATIONS = [
  ['北京 / Beijing', /北京|beijing/i],
  ['伦敦 / London', /伦敦|london/i],
  ['库比蒂诺 / Cupertino', /库比蒂诺|cupertino/i],
  ['巴黎 / Paris', /巴黎|paris/i],
  ['美国 / United States', /美国|美國|united states|usa|u\.s\.|\bus\b/i],
  ['加拿大 / Canada', /加拿大|canada/i],
  ['墨西哥 / Mexico', /墨西哥|mexico/i],
  ['法国 / France', /法国|france/i],
  ['加利福尼亚州 / California', /加利福尼亚|california/i],
];

const KNOWN_ENTITIES = [
  ['珠穆朗玛峰 / Mount Everest', /珠穆朗玛峰|mount everest|everest/i],
  ['苹果公司 / Apple Inc.', /苹果公司|apple inc\.?|\bapple\b/i],
  ['水 / Water', /水|water/i],
  ['2008 Summer Olympics', /2008.*奥运|奥运.*2008|2008.*olympic|olympic.*2008/i],
  ['2026 FIFA World Cup', /2026.*世界杯|世界杯.*2026|2026.*world cup|world cup.*2026/i],
];

export function extractClaimSlots(claimText, claimId = 'claim') {
  const text = String(claimText || '').trim();
  const slots = [];
  const add = (slotType, claimedValue, weight, rationale, extra = {}) => {
    if (claimedValue === undefined || claimedValue === null || claimedValue === '') return;
    slots.push({
      slotId: `${claimId}_claimed_${slotType}_${slots.length + 1}`,
      slotType,
      claimedValue,
      weight,
      rationale,
      ...extra,
    });
  };

  const subject = extractSubject(text);
  if (subject) add('subject', subject, 0.22, 'Subject extracted from the claim text.');

  const event = extractEvent(text);
  if (event) add('event', event, 0.24, 'Event extracted from the claim text.');

  const predicate = extractPredicate(text);
  if (predicate) add('predicate', predicate, 0.18, 'Predicate extracted from the claim text.');

  const members = extractMembers(text);
  if (members.length >= 2) add('members', members, 0.5, 'Personnel or membership list extracted from the claim text.');

  const years = [...new Set([...text.matchAll(/(?:19|20)\d{2}/g)].map((match) => match[0]))];
  for (const year of years) add('time', year, 0.16, 'Year extracted from the claim text.');

  const locations = extractKnownValues(text, KNOWN_LOCATIONS);
  if (locations.length === 1) add('location', locations[0], 0.3, 'Location extracted from the claim text.');
  if (locations.length > 1) add('location', locations, 0.34, 'Location set extracted from the claim text.');

  const numbers = extractNumbers(text).filter((item) => !years.includes(String(item.value)));
  for (const item of numbers) add('number', item.value, 0.28, 'Number extracted from the claim text.', { unitHint: item.unit });

  const unit = extractUnit(text);
  if (unit) add('unit', unit, 0.08, 'Unit extracted from the claim text.');

  const scope = extractScope(text);
  if (scope) add('scope', scope, 0.12, 'Scope or qualifier extracted from the claim text.');

  const source = extractSource(text);
  if (source) add('source', source, 0.12, 'Source attribution extracted from the claim text.');

  const causality = extractCausality(text);
  if (causality) add('causality', causality, 0.22, 'Causal relation extracted from the claim text.');

  const modality = extractModality(text);
  if (modality) add('modality', modality, 0.08, 'Modality extracted from the claim text.');

  return normalizeWeights(slots.length ? slots : [{
    slotId: `${claimId}_claimed_text_1`,
    slotType: 'claim_text',
    claimedValue: text,
    weight: 1,
    rationale: 'Fallback text slot because no structured slot could be extracted.',
  }]);
}

function extractSubject(text) {
  const known = extractKnownValues(text, KNOWN_ENTITIES);
  if (known[0]) return known[0];

  const patterns = [
    /^([^，。,；;]+?)(?:是|为|位于|总部位于|由|在|导致|会|将)/,
    /^(.+?)(?:\s+is\s+|\s+was\s+|\s+will\s+|\s+causes?\s+)/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return cleanup(match[1]);
  }
  return '';
}

function extractEvent(text) {
  if (/2008.*奥运|奥运.*2008|2008.*olympic|olympic.*2008/i.test(text)) return '2008 Summer Olympics';
  if (/2026.*世界杯|世界杯.*2026|2026.*world cup|world cup.*2026/i.test(text)) return '2026 FIFA World Cup';
  if (/奥运|olympic/i.test(text)) return 'Olympics';
  if (/世界杯|world cup/i.test(text)) return 'FIFA World Cup';
  if (/裁员|layoff/i.test(text)) return 'layoff';
  if (/沸腾|沸点|boiling point|boils?/i.test(text)) return 'boiling point';
  return '';
}

function extractPredicate(text) {
  if (/总部位于|headquarter/i.test(text)) return 'headquartered in';
  if (/共同举办|co-host|jointly host/i.test(text)) return 'jointly hosted by';
  if (/举办|hosted|held/i.test(text)) return 'hosted by / held in';
  if (/海拔最高|最高的山峰|highest mountain|highest above sea level/i.test(text)) return 'is highest mountain above sea level';
  if (/导致|causes?|lead[s]? to|result[s]? in/i.test(text)) return 'causes';
  if (/沸腾|沸点|boiling point|boils?/i.test(text)) return 'boils at';
  if (/裁员|layoff/i.test(text)) return 'will lay off';
  if (/是|为| is | are | was /i.test(` ${text} `)) return 'is';
  return '';
}

function extractMembers(text) {
  if (!/(?:宇航员|人员|成员|名单|乘组|crew|members?)/i.test(text)) return [];
  const match = text.match(/(?:为|是|包括|包含|名单(?:为)?[:：]?)\s*([^。！？!?；;\n]+)/i);
  if (!match?.[1]) return [];
  const values = match[1]
    .replace(/[：:]\s*$/, '')
    .split(/\s*(?:、|,|，|和|及|与|以及|and)\s*/i)
    .map((item) => item.replace(/[。；;：:]\s*$/, '').trim())
    .filter((item) => item.length >= 2);
  return values.length >= 2 ? values : [];
}

function extractNumbers(text) {
  const values = [];
  for (const match of text.matchAll(/(\d+(?:\.\d+)?)\s*(%|％|摄氏度|°c|celsius|亿美元|万美元|美元|人)?/gi)) {
    values.push({ value: Number(match[1]), unit: normalizeUnit(match[2]) });
  }
  return values;
}

function extractUnit(text) {
  if (/%|％/.test(text)) return 'percent';
  if (/摄氏度|°c|celsius/i.test(text)) return 'celsius';
  if (/亿美元|万美元|美元|usd|dollar/i.test(text)) return 'money';
  return '';
}

function extractScope(text) {
  const scopes = [];
  const withoutCompoundEventNames = text.replace(/世界杯|world cup/gi, '');
  if (/世界|全球|earth|world/i.test(withoutCompoundEventNames)) scopes.push('world / Earth');
  if (/海拔|above sea level/i.test(text)) scopes.push('above sea level');
  if (/标准大气压|standard atmosphere|sea level pressure/i.test(text)) scopes.push('standard atmospheric pressure');
  if (/共同|co-host|jointly/i.test(text)) scopes.push('joint scope');
  else if (/(2026.*世界杯|世界杯.*2026|2026.*world cup|world cup.*2026)/i.test(text) && /举办|hosted|held/i.test(text)) scopes.push('host scope unspecified');
  if (/任何|all|no .*any|没有.*任何/i.test(text)) scopes.push('absolute scope');
  if (/下周|next week/i.test(text)) scopes.push('future time');
  if (scopes.length === 0) return '';
  return scopes.length === 1 ? scopes[0] : scopes;
}

function extractSource(text) {
  if (/匿名账号|anonymous account|anonymous source/i.test(text)) return 'anonymous account';
  if (/官方|official/i.test(text)) return 'official source';
  return '';
}

function extractCausality(text) {
  if (/导致|causes?|lead[s]? to|result[s]? in/i.test(text)) return 'direct causation';
  if (/相关|correlat/i.test(text)) return 'correlation';
  return '';
}

function extractModality(text) {
  if (/将|将会|将于|下周|未来|will|next week/i.test(text)) return 'future claim';
  if (/可能|据称|claimed|alleged/i.test(text)) return 'qualified claim';
  return '';
}

function extractKnownValues(text, list) {
  return list.filter(([, pattern]) => pattern.test(text)).map(([value]) => value);
}

function normalizeWeights(slots) {
  const total = slots.reduce((sum, slot) => sum + Number(slot.weight || 0), 0) || 1;
  return slots.map((slot) => ({ ...slot, weight: round3(Number(slot.weight || 0) / total) }));
}

function normalizeUnit(unit = '') {
  if (!unit) return '';
  if (/%|％/.test(unit)) return 'percent';
  if (/摄氏度|°c|celsius/i.test(unit)) return 'celsius';
  if (/美元|usd|dollar/i.test(unit)) return 'money';
  return unit;
}

function cleanup(value) {
  return String(value || '').replace(/^据称|^报道称|^有人称|^某匿名账号爆料[，,]?/, '').trim();
}

function round3(value) {
  return Number(Number(value || 0).toFixed(3));
}
