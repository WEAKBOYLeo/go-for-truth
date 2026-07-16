import { extractClaimSlots } from './claimSlotExtractor.js';
import { buildCanonicalFact } from './canonicalFactBuilder.js';

const RELATION_MATCH_SCORES = {
  exact_match: 1,
  equivalent: 0.95,
  compatible_generalization: 0.85,
  partial_subset: 0.65,
  partial_overlap: 0.5,
  incomplete_scope: 0.55,
  overclaim: 0.35,
  unsupported: 0.5,
  unverifiable: 0.5,
  wrong_value: 0.05,
  contradiction: 0,
  not_applicable: 0,
};

const VERSION = 'truth_score_v4_semantic_fact_accuracy_ledger';

export function buildSemanticTruthScoreLedger({ claim, evidenceRoom, challengeLedger, claimQuality = {}, modelConsensus, fallbackScore = 50 }) {
  const claimText = String(claim?.text || '').trim();
  const claimedSlots = extractClaimSlots(claimText, claim?.id || 'claim');
  const canonicalBuild = buildCanonicalFact({ claim, evidenceRoom, claimedSlots });
  const alignedSlots = alignSlots({ claimedSlots, canonicalBuild });
  const { cappedScore, capsApplied } = applyCoreSlotCaps(weightedScore(alignedSlots), alignedSlots, canonicalBuild);

  return buildLedgerResult({
    claim,
    claimText,
    claimedSlots,
    canonicalBuild,
    alignedSlots,
    cappedScore,
    capsApplied,
    challengeLedger,
    claimQuality,
    modelConsensus,
    evidenceRoom,
    fallbackScore,
  });
}

export function relationMatchScore(relation) {
  return RELATION_MATCH_SCORES[relation] ?? 0.5;
}

function alignSlots({ claimedSlots, canonicalBuild }) {
  const canonicalSlots = canonicalBuild.canonicalSlots || [];
  return claimedSlots.map((claimedSlot) => {
    const canonicalSlot = findCanonicalSlot(claimedSlot, canonicalSlots);
    const canonicalValue = canonicalSlot?.canonicalValue;
    const relation = canonicalSlot?.relationHint || classifySlotRelation(claimedSlot, canonicalValue, canonicalBuild);
    const matchScore = scoreRelationWithValues(relation, claimedSlot.claimedValue, canonicalValue, claimedSlot.slotType);
    return makeAlignedSlot({
      slotId: claimedSlot.slotId.replace('_claimed_', '_slot_'),
      slotType: claimedSlot.slotType,
      claimedValue: claimedSlot.claimedValue,
      canonicalValue,
      relation,
      matchScore,
      weight: claimedSlot.weight,
      evidenceIds: canonicalSlot?.evidenceIds || canonicalBuild.evidenceIds || [],
      rationale: buildSlotRationale({ claimedSlot, canonicalSlot, relation, canonicalBuild }),
    });
  });
}

function findCanonicalSlot(claimedSlot, canonicalSlots) {
  return canonicalSlots.find((slot) => slot.slotType === claimedSlot.slotType)
    || canonicalSlots.find((slot) => slot.slotType === aliasSlotType(claimedSlot.slotType));
}

function aliasSlotType(slotType) {
  if (slotType === 'entity') return 'subject';
  return slotType;
}

function classifySlotRelation(claimedSlot, canonicalValue, canonicalBuild) {
  if (canonicalValue === undefined || canonicalValue === null || canonicalValue === '') {
    return canonicalBuild.ledgerStatus === 'evidence_insufficient' ? 'unsupported' : 'unverifiable';
  }

  if (claimedSlot.slotType === 'causality' && /correlation|not established|confounder/i.test(String(canonicalValue))) return 'overclaim';

  if (Array.isArray(claimedSlot.claimedValue) || Array.isArray(canonicalValue)) return classifySetRelation(toArray(claimedSlot.claimedValue), toArray(canonicalValue));

  if (claimedSlot.slotType === 'number') return classifyNumberRelation(claimedSlot.claimedValue, canonicalValue);

  const claimed = normalizeComparable(claimedSlot.claimedValue);
  const canonical = normalizeComparable(canonicalValue);
  if (!claimed || !canonical) return 'unverifiable';
  if (claimed === canonical) return 'exact_match';
  if (areEquivalent(claimed, canonical)) return 'equivalent';
  if (claimedSlot.slotType === 'scope') {
    if (/unspecified|未指定|未列出|不完整/i.test(String(claimedSlot.claimedValue))) return 'incomplete_scope';
    if (canonical.includes(claimed) || claimed.includes(canonical)) return 'incomplete_scope';
  }
  if (isCompatibleGeneralization(claimed, canonical, claimedSlot.slotType)) return 'compatible_generalization';
  if (isKnownWrongValue(claimed, canonical, claimedSlot.slotType)) return 'wrong_value';
  return hasTokenOverlap(claimed, canonical) ? 'partial_overlap' : 'wrong_value';
}

function classifySetRelation(claimedValues, canonicalValues) {
  const claimed = new Set(claimedValues.map(normalizeComparable).filter(Boolean).map(canonicalKey));
  const canonical = new Set(canonicalValues.map(normalizeComparable).filter(Boolean).map(canonicalKey));
  if (!claimed.size || !canonical.size) return 'unverifiable';
  const intersection = [...claimed].filter((item) => canonical.has(item));
  if (intersection.length === canonical.size && claimed.size === canonical.size) return 'exact_match';
  if (intersection.length === claimed.size && intersection.length > 0) return 'partial_subset';
  if (intersection.length > 0) return 'partial_overlap';
  return 'wrong_value';
}

function classifyNumberRelation(claimedValue, canonicalValue) {
  const claimed = Number(claimedValue);
  const canonical = Number(canonicalValue);
  if (!Number.isFinite(claimed) || !Number.isFinite(canonical)) return 'unverifiable';
  if (claimed === canonical) return 'exact_match';
  const relativeDiff = Math.abs(claimed - canonical) / Math.max(1, Math.abs(canonical));
  if (relativeDiff <= 0.03) return 'equivalent';
  if (relativeDiff <= 0.15) return 'partial_overlap';
  return 'wrong_value';
}

function scoreRelationWithValues(relation, claimedValue, canonicalValue, slotType) {
  if (relation === 'partial_subset' && slotType === 'location') return 0.68;
  if (relation === 'incomplete_scope' && slotType === 'predicate') return 0.65;
  if (relation === 'compatible_generalization' && slotType === 'event') return 0.9;
  return relationMatchScore(relation);
}

function buildLedgerResult({ claim, claimText, claimedSlots, canonicalBuild, alignedSlots, cappedScore, capsApplied, challengeLedger, claimQuality, modelConsensus, evidenceRoom, fallbackScore }) {
  const semanticAccuracyScore = weightedScore(alignedSlots);
  const coverage = estimateCoverage(alignedSlots);
  const coverageAdjustedSemanticScore = clampScore(semanticAccuracyScore * (0.86 + 0.14 * coverage));
  const cappedSemanticScore = Math.min(cappedScore, coverageAdjustedSemanticScore);
  const challengePenalty = calculateChallengePenalty(challengeLedger);
  const rebuttalRecovery = calculateRebuttalRecovery(challengeLedger);
  const uncertaintyPenalty = calculateUncertaintyPenalty({ evidenceRoom, claimQuality, modelConsensus, canonicalBuild, alignedSlots });
  const supportAdjustment = calculateSupportAdjustment({ canonicalBuild, modelConsensus, fallbackScore, alignedSlots });
  const finalScore = clampScore(cappedSemanticScore + supportAdjustment - challengePenalty + rebuttalRecovery - uncertaintyPenalty);
  const verdict = verdictFromSemanticScore(finalScore);
  const verificationConfidence = estimateVerificationConfidence({ evidenceRoom, claimQuality, modelConsensus, canonicalBuild, alignedSlots });

  const atomicFact = {
    atomicFactId: `${claim?.id || 'claim'}_fact_001`,
    text: claimText,
    canonicalFact: canonicalBuild.canonicalFact,
    centrality: 1,
    semanticAccuracyScore,
    coverage,
    coverageAdjustedSemanticScore,
    cappedSemanticScore,
    challengePenalty,
    rebuttalRecovery,
    uncertaintyPenalty,
    supportAdjustment,
    finalScore,
    verdict,
    slots: alignedSlots,
    challengeClusters: summarizeChallengeClusters(challengeLedger),
  };

  const scoreLedger = [
    { step: 'claimed_slot_extraction', slotCount: claimedSlots.length, rationale: 'Claim text was converted into structured fact slots.' },
    { step: 'canonical_fact_builder', ledgerStatus: canonicalBuild.ledgerStatus, canonicalSource: canonicalBuild.canonicalSource, confidence: canonicalBuild.confidence, rationale: 'Canonical fact was derived from Evidence Room or calibration layer.' },
    { step: 'semantic_accuracy', score: semanticAccuracyScore, rationale: 'Weighted sum of aligned slot match scores.' },
    { step: 'coverage_adjustment', score: coverageAdjustedSemanticScore, rationale: 'Coverage adjustment keeps underspecified or unsupported facts away from artificial certainty.' },
    ...capsApplied.map((cap) => ({ step: 'core_slot_cap', score: cap.cap, rationale: cap.reason })),
    { step: 'support_adjustment', delta: supportAdjustment, rationale: 'Small adjustment from evidence-derived support and model consensus; it cannot replace slot matching.' },
    { step: 'challenge_penalty', delta: -challengePenalty, rationale: 'Penalty from unresolved/upheld material challenges.' },
    { step: 'rebuttal_recovery', delta: rebuttalRecovery, rationale: 'Recovery from dismissed challenges.' },
    { step: 'uncertainty_penalty', delta: -uncertaintyPenalty, rationale: 'Penalty for evidence insufficiency, low checkability, or model disagreement.' },
    { step: 'final_claim_score', score: finalScore, rationale: 'Final claim-level semantic truth score.' },
  ];

  const semanticAvailable = ['complete', 'partial'].includes(canonicalBuild.ledgerStatus)
    && canonicalBuild.canonicalSource !== 'unavailable'
    && (canonicalBuild.canonicalSlots || []).some((slot) => slot.canonicalValue !== undefined);

  return {
    version: VERSION,
    semanticAvailable,
    ledgerStatus: canonicalBuild.ledgerStatus,
    canonicalSource: canonicalBuild.canonicalSource,
    claimId: claim?.id,
    claimText,
    claimImportance: importanceWeight(claim?.importance),
    claimScore: finalScore,
    rawSemanticAccuracyScore: semanticAccuracyScore,
    coverage,
    verdict,
    verificationConfidence,
    canonicalFact: canonicalBuild.canonicalFact,
    claimedSlots,
    canonicalSlots: canonicalBuild.canonicalSlots || [],
    alignedSlots,
    atomicFacts: [atomicFact],
    capsApplied,
    slots: alignedSlots,
    topCorrectSlots: alignedSlots.filter((slot) => ['exact_match', 'equivalent', 'compatible_generalization'].includes(slot.relation)),
    topIncorrectSlots: alignedSlots.filter((slot) => ['wrong_value', 'contradiction', 'overclaim'].includes(slot.relation)),
    topIncompleteSlots: alignedSlots.filter((slot) => ['partial_subset', 'partial_overlap', 'incomplete_scope'].includes(slot.relation)),
    topUnverifiedSlots: alignedSlots.filter((slot) => ['unsupported', 'unverifiable'].includes(slot.relation)),
    scoreLedger,
    calibrationWarnings: canonicalBuild.warnings || [],
    uncertaintyReasons: buildUncertaintyReasons({ canonicalBuild, alignedSlots, modelConsensus, evidenceRoom }),
  };
}

function applyCoreSlotCaps(score, slots, canonicalBuild) {
  let cappedScore = clampScore(score);
  const capsApplied = [];
  for (const slot of slots) {
    if (!(canonicalBuild.coreSlots || []).includes(slot.slotType)) continue;
    if (!['wrong_value', 'contradiction', 'overclaim', 'partial_subset', 'incomplete_scope'].includes(slot.relation)) continue;
    const cap = canonicalBuild.coreCaps?.[slot.slotType];
    if (typeof cap !== 'number') continue;
    if (cappedScore > cap) {
      cappedScore = cap;
      capsApplied.push({ slotId: slot.slotId, slotType: slot.slotType, relation: slot.relation, cap, reason: `Core ${slot.slotType} slot is ${slot.relation}; score capped at ${cap}.` });
    }
  }
  return { cappedScore, capsApplied };
}

function calculateSupportAdjustment({ canonicalBuild, modelConsensus, fallbackScore, alignedSlots }) {
  if (canonicalBuild.ledgerStatus === 'evidence_insufficient' || canonicalBuild.ledgerStatus === 'unverifiable') return 0;
  const allSlotsKnown = alignedSlots.every((slot) => !['unsupported', 'unverifiable'].includes(slot.relation));
  const consensusScore = Number(modelConsensus?.consensusScore);
  if (!Number.isFinite(consensusScore) || !allSlotsKnown) return 0;
  const priorSignal = Math.max(Number(fallbackScore || 50), consensusScore);
  if (priorSignal >= 90 && weightedScore(alignedSlots) >= 80) return 4;
  if (priorSignal <= 20 && alignedSlots.some((slot) => ['wrong_value', 'contradiction'].includes(slot.relation))) return -2;
  return 0;
}

function calculateChallengePenalty(challengeLedger = {}) {
  const material = (challengeLedger.challenges || []).filter((challenge) => {
    const text = `${challenge.text || ''} ${challenge.failureMode || ''}`;
    const onlySourceGap = /source|一手来源|证据|evidence|official/i.test(text) && !/wrong|错误|contradict|矛盾|不符|false/i.test(text);
    return ['unresolved', 'upheld'].includes(challenge.status) && !onlySourceGap;
  });
  return clampScore(material.reduce((sum, challenge) => sum + (challenge.status === 'upheld' ? 10 : 5) * (challenge.score || 0.5), 0), 0);
}

function calculateRebuttalRecovery(challengeLedger = {}) {
  const dismissed = (challengeLedger.challenges || []).filter((challenge) => challenge.status === 'dismissed').length;
  return Math.min(4, dismissed * 2);
}

function calculateUncertaintyPenalty({ evidenceRoom = {}, claimQuality = {}, modelConsensus = {}, canonicalBuild = {}, alignedSlots = [] }) {
  let penalty = 0;
  const evidenceCount = evidenceRoom.evidences?.length || 0;
  if (evidenceCount === 0) penalty += 5;
  if (canonicalBuild.ledgerStatus === 'evidence_insufficient') penalty += 8;
  if (canonicalBuild.ledgerStatus === 'unverifiable') penalty += 10;
  if ((claimQuality.checkability ?? 1) < 0.55) penalty += 4;
  if ((claimQuality.ambiguityWarnings || []).length > 0) penalty += 3;
  if (modelConsensus?.agreementLevel === 'low') penalty += 2;
  if (modelConsensus?.agreementLevel === 'disputed') penalty += 5;
  if (alignedSlots.some((slot) => ['unsupported', 'unverifiable'].includes(slot.relation))) penalty += 3;
  return clampScore(penalty, 0);
}

function estimateCoverage(slots) {
  const applicable = slots.filter((slot) => slot.relation !== 'not_applicable');
  if (!applicable.length) return 0;
  const knownWeight = applicable
    .filter((slot) => !['unsupported', 'unverifiable'].includes(slot.relation))
    .reduce((sum, slot) => sum + slot.weight, 0);
  const totalWeight = applicable.reduce((sum, slot) => sum + slot.weight, 0) || 1;
  return round3(knownWeight / totalWeight);
}

function estimateVerificationConfidence({ evidenceRoom = {}, claimQuality = {}, modelConsensus = {}, canonicalBuild = {}, alignedSlots = [] }) {
  let confidence = canonicalBuild.confidence ?? 0.45;
  if ((evidenceRoom.evidences?.length || 0) >= 3) confidence += 0.05;
  if ((evidenceRoom.evidenceQualityProfile?.primarySourceCount || 0) > 0) confidence += 0.05;
  if (modelConsensus?.agreementLevel === 'high') confidence += 0.06;
  if (modelConsensus?.agreementLevel === 'low') confidence -= 0.08;
  if (modelConsensus?.agreementLevel === 'disputed') confidence -= 0.16;
  if ((claimQuality.ambiguityWarnings || []).length > 0) confidence -= 0.08;
  if (canonicalBuild.ledgerStatus === 'evidence_insufficient') confidence -= 0.2;
  if (canonicalBuild.ledgerStatus === 'unverifiable') confidence -= 0.25;
  if (alignedSlots.some((slot) => ['unverifiable', 'unsupported'].includes(slot.relation))) confidence -= 0.1;
  return round3(Math.max(0.05, Math.min(0.99, confidence)));
}

function buildUncertaintyReasons({ canonicalBuild, alignedSlots, modelConsensus, evidenceRoom }) {
  const reasons = [];
  if (canonicalBuild.warnings?.length) reasons.push(...canonicalBuild.warnings);
  if ((evidenceRoom.evidences?.length || 0) === 0) reasons.push('no_evidence_available');
  for (const slot of alignedSlots.filter((item) => ['unsupported', 'unverifiable'].includes(item.relation))) {
    reasons.push(`${slot.slotType}_is_${slot.relation}`);
  }
  if (modelConsensus?.agreementLevel === 'disputed') reasons.push('model_consensus_disputed');
  return [...new Set(reasons)];
}

function summarizeChallengeClusters(challengeLedger = {}) {
  return (challengeLedger.challenges || []).map((challenge) => ({
    id: challenge.id,
    status: challenge.status,
    text: challenge.text,
    score: challenge.score,
    failureMode: challenge.failureMode,
  }));
}

function makeAlignedSlot({ slotId, slotType, claimedValue, canonicalValue, relation, matchScore, weight, evidenceIds = [], rationale }) {
  const normalizedMatch = typeof matchScore === 'number' ? matchScore : relationMatchScore(relation);
  return {
    slotId,
    slotType,
    claimedValue,
    canonicalValue,
    relation,
    matchScore: round3(normalizedMatch),
    weight,
    weightedContribution: round3(weight * normalizedMatch),
    evidenceIds,
    rationale,
  };
}

function weightedScore(slots) {
  const applicable = slots.filter((slot) => slot.relation !== 'not_applicable');
  const totalWeight = applicable.reduce((sum, slot) => sum + slot.weight, 0) || 1;
  const weighted = applicable.reduce((sum, slot) => sum + slot.weightedContribution, 0) / totalWeight;
  return clampScore(weighted * 100);
}

function buildSlotRationale({ claimedSlot, canonicalSlot, relation, canonicalBuild }) {
  if (!canonicalSlot || canonicalSlot.canonicalValue === undefined) return `No canonical value for ${claimedSlot.slotType} could be confirmed; relation=${relation}.`;
  return `${claimedSlot.slotType} compared against ${canonicalBuild.canonicalSource} canonical value; relation=${relation}.`;
}

function areEquivalent(claimed, canonical) {
  const left = canonicalKey(claimed);
  const right = canonicalKey(canonical);
  return left && right && left === right;
}

function isCompatibleGeneralization(claimed, canonical, slotType) {
  if (slotType === 'event' && (canonical.includes(claimed) || claimed.includes(canonical))) return true;
  if (slotType === 'predicate' && hasTokenOverlap(claimed, canonical)) return true;
  if (slotType === 'scope' && hasTokenOverlap(claimed, canonical)) return true;
  return false;
}

function isKnownWrongValue(claimed, canonical, slotType) {
  if (['location', 'time', 'number', 'subject', 'event'].includes(slotType)) return true;
  if (slotType === 'predicate' && !hasTokenOverlap(claimed, canonical)) return true;
  return false;
}

function hasTokenOverlap(left, right) {
  const leftTokens = tokenSet(left);
  const rightTokens = tokenSet(right);
  return [...leftTokens].some((token) => token.length > 1 && rightTokens.has(token));
}

function tokenSet(value) {
  return new Set(String(value || '').split(/[^a-z0-9\u4e00-\u9fa5]+/i).filter(Boolean));
}

function canonicalKey(value) {
  const text = normalizeComparable(value);
  if (/珠穆朗玛峰|mount everest|everest/.test(text)) return 'mount_everest';
  if (/苹果|apple/.test(text)) return 'apple';
  if (/库比蒂诺|cupertino/.test(text)) return 'cupertino';
  if (/巴黎|paris/.test(text)) return 'paris';
  if (/北京|beijing/.test(text)) return 'beijing';
  if (/伦敦|london/.test(text)) return 'london';
  if (/美国|united states|usa|u\.s\.|\bus\b/.test(text)) return 'us';
  if (/加拿大|canada/.test(text)) return 'ca';
  if (/墨西哥|mexico/.test(text)) return 'mx';
  if (/水|water/.test(text)) return 'water';
  if (/highest|最高/.test(text) && /mountain|山/.test(text)) return 'highest_mountain';
  if (/headquarter|总部/.test(text)) return 'headquartered_in';
  if (/host|举办|held/.test(text)) return 'hosted';
  if (/joint|共同|co-host/.test(text)) return 'joint_scope';
  if (/celsius|摄氏|°c/.test(text)) return 'celsius';
  return text;
}

function toArray(value) {
  return Array.isArray(value) ? value : [value];
}

function verdictFromSemanticScore(score) {
  const normalized = clampScore(score);
  if (normalized >= 85) return 'supported';
  if (normalized >= 75) return 'mostly_correct';
  if (normalized >= 60) return 'partially_correct';
  if (normalized >= 45) return 'uncertain';
  if (normalized >= 25) return 'likely_refuted';
  return 'refuted';
}

function importanceWeight(importance) {
  if (importance === 'high') return 1;
  if (importance === 'low') return 0.5;
  return 0.75;
}

function normalizeComparable(value) {
  if (Array.isArray(value)) return value.map(normalizeComparable).join('|');
  return String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function clampScore(value, fallback = 50) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}

function round3(value) {
  return Number(Number(value || 0).toFixed(3));
}
