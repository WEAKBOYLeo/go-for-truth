export function assessClaimQuality(claim) {
  const ambiguityWarnings = [];
  const text = claim.text || '';
  const entities = claim.entities?.length ? claim.entities : extractEntities(text);
  const hasTime = Boolean(claim.timeScope) || /昨天|今天|去年|今年|下周|明天|\d{4}|月|日|week|month|year|yesterday|today|tomorrow|next\s+week/i.test(text);
  const hasQuantity = Boolean(claim.quantity) || /\d|万|亿|%|美元|人民币|million|billion|percent/i.test(text);
  const isVagueSubject = /某项目|某团队|某[^，。；;]*(协议|公司|机构|DAO|交易所|项目|团队)|该协议|该项目|团队|有人|据说|传闻|匿名|anonymous\s+team|anonymous\s+project|some\s+(team|project|protocol)|the\s+team|rumou?r/i.test(text);
  const isSecretOrUnverifiable = /秘密|未公开|secret|not\s+public|unannounced/i.test(text);
  const atomicity = /，|,| and |并且|同时|还/.test(text) ? 'compound' : 'atomic';

  if (entities.length === 0 || isVagueSubject) ambiguityWarnings.push('subject_or_entity_is_underspecified');
  if (isSecretOrUnverifiable) ambiguityWarnings.push('claim_depends_on_unpublic_information');
  if ((claim.category === 'event' || claim.category === 'number') && !hasTime) ambiguityWarnings.push('time_scope_is_not_explicit');
  if (claim.category === 'number' && !hasQuantity) ambiguityWarnings.push('quantity_is_not_explicit');

  const checkability = clamp01(
    0.78
    + (entities.length > 0 ? 0.1 : -0.18)
    + (hasTime ? 0.05 : -0.04)
    + (hasQuantity ? 0.04 : 0)
    - (atomicity === 'compound' ? 0.08 : 0)
    - ambiguityWarnings.length * 0.08,
  );

  return {
    atomicity,
    checkability: Number(checkability.toFixed(3)),
    ambiguityWarnings,
    entities,
    timeScope: claim.timeScope || (hasTime ? 'detected_in_text' : undefined),
    quantity: claim.quantity || (hasQuantity ? 'detected_in_text' : undefined),
  };
}

function extractEntities(text) {
  const ascii = String(text).match(/[A-Z][A-Za-z0-9_-]{2,}/g) || [];
  const cjk = String(text).match(/[\p{Script=Han}A-Za-z0-9_-]*(项目|团队|公司|协议|机构|政府|交易所|基金|DAO)[\p{Script=Han}A-Za-z0-9_-]*/gu) || [];
  return [...new Set([...ascii, ...cjk])].slice(0, 5);
}

function clamp01(value) {
  return Math.max(0, Math.min(1, Number(value)));
}
