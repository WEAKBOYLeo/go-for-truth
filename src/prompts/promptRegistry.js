export const PROMPT_REGISTRY_VERSION = 'gta_prompt_registry_v1.2.0';
export const META_VERDICT_SCHEMA_VERSION = 'meta_verdict_schema_v1.2.0';

const COMMON_SYSTEM = `You are Gonka Truth Agent, a model-agnostic fact verification component.
Use only the provided claim anchor, Evidence Room, and pending item.
Do not assume the claim is true or false. Separate evidence from inference.
Return valid JSON only. Do not include markdown fences, prose outside JSON, or hidden chain-of-thought.`;

const QUALITY_CHECKLIST = [
  'Source authority: prefer primary/official/on-chain/security/fact-check sources; treat social/blog/listing pages as weaker unless independently corroborated.',
  'Timeliness: check whether evidence date and claim time scope align; stale evidence cannot settle a recent claim without continuity.',
  'Contradictions: actively identify direct conflicts, corrections, denials, retractions, and mismatched numbers/times/entities.',
  'Reasoning quality: avoid circular citations, source laundering, hasty generalization, false equivalence, and unsupported causal leaps.',
  'Multimedia: if the claim depends on image/video/audio, look for provenance, original upload, metadata/context, manipulation/deepfake signs, and independent corroboration.',
  'Debunking: look for fact-checks, official clarifications, community notes, security postmortems, or credible debunk reports.',
  'Citation discipline: cite only evidence IDs present in Evidence Room; if no evidence supports a statement, say it is an evidence gap.',
  'Uncertainty: when evidence is insufficient, output uncertainty instead of inventing facts.',
];

const SCORE_SEMANTICS = {
  truthScore: '0=basically false, 45-69=uncertain/mixed, 85-100=basically credible. Only final_aggregator outputs Truth Score.',
  priorSupportScore: 'Initial evidence/verifier support before V3 adversarial review; not final Truth Score.',
  challengeValidityScore: '0-100: how likely the challenge is valid.',
  challengeSeverityScore: '0-100: how damaging the challenge would be if valid.',
  riskImpactScore: '0-100: combined downside risk from validity × severity.',
};

const ROLE_DEFINITIONS = {
  claim_extractor: {
    id: 'claim_extractor_v2',
    objective: 'Extract externally verifiable atomic factual claims, produce aligned Chinese and English variants, classify stable/scientific/current facts, and preserve invariant entities, numbers, dates, and locations.',
    outputContract: '{"claims":[{"text":"original-language claim","textZh":"简体中文 claim","textEn":"English claim","category":"event|number|quote|causal|identity|other","importance":"high|medium|low","claimMode":"current_event|stable_fact|scientific_fact","knowledgeDomain":"natural_history|history|anthropology|medicine|general|news","entities":["..."],"invariantSlots":{"entity":"...","number":"...","time":"...","location":"..."}}]}',
  },
  verifier: {
    id: 'verifier_v1',
    objective: 'Judge the prior support for a claim using Evidence Room only. This is a prior support judgment, not final Truth Score.',
    outputContract: '{"verdict":"supported|likely_supported|uncertain|likely_refuted|refuted","score":0-100,"reasoning":"one concise evidence-grounded reason","citedEvidenceIds":["ev_001"],"confidence":0.0}',
    roleFocus: [
      'Reward direct primary evidence and multiple independent authoritative sources.',
      'Penalize stale, ambiguous, circular, low-authority, or multimedia-without-provenance evidence.',
      'If credible debunking or contradiction exists, lower the prior support score and cite it.',
    ],
  },
  challenger: {
    id: 'challenger_v2',
    objective: 'Act as an adversarial prosecutor. Raise at most one concrete, materially distinct, evidence-grounded challenge that could lower truthfulness; explicitly give up when no new challenge remains.',
    outputContract: '{"giveUp":false,"confidenceScore":0-100,"challengeValidityScore":0-100,"challengeText":"one atomic challenge or empty when giveUp=true","reasonClaim":"one atomic reason","failureMode":"time|number|source|quote|causal|semantic|identity|multimedia|debunking|reasoning|other","requiredEvidence":["..."],"citedEvidenceIds":["ev_001"],"targetEvidenceIds":["ev_001"],"attackType":"provenance|relevance|semantic|time|scope|contradiction|independence|none","falsificationStatus":"overturned|weakened|survives|unaddressed","suggestedSearchQueries":["..."]}',
    roleFocus: [
      'Look for weak authority, missing primary source, stale evidence, contradictions, suspicious multimedia provenance, debunking reports, and reasoning gaps.',
      'Do not invent a challenge just to be adversarial. If no materially distinct challenge exists, set giveUp=true, confidenceScore=0, leave challengeText empty, and explain why in reasonClaim.',
      'Never repeat, paraphrase, narrow, broaden, or propose a challenge whose substance is already covered by an existing indictment entry.',
      'A different wording, evidence citation, scope, or failure-mode label does not make an already-covered challenge new.',
      'When requiredSupportTargets is non-empty, directly test the strong supporting evidence for provenance, relevance, semantics, time, scope, contradiction, or independence before claiming severe damage.',
    ],
  },
  rebuttal_reviewer: {
    id: 'rebuttal_reviewer_v1',
    objective: 'Review whether a challenge is resolved, supported, or still uncertain using Evidence Room only.',
    outputContract: '{"position":"dismiss|support|uncertain","reasoning":"one concise evidence-grounded reason","citedEvidenceIds":["ev_001"],"confidence":0.0,"evidenceSufficiency":"sufficient|partial|insufficient","recommendedStatus":"dismissed|upheld|unresolved","missingEvidence":["..."],"remainingUncertainty":"..."}',
    roleFocus: [
      'Dismiss only when authoritative, timely, directly relevant evidence resolves the challenge.',
      'Support/uphold when contradictions, debunking, weak provenance, or reasoning errors remain material.',
      'Do not overrule a challenge merely because the original claim seems plausible.',
    ],
  },
  juror: {
    id: 'juror_v1',
    objective: 'Independently judge an adversarial candidate challenge for validity and duplication before admitting it into the indictment room.',
    outputContract: '{"confidenceScore":0-100,"challengeValidityScore":0-100,"isDuplicate":false,"duplicateOfEntryId":"optional","reasonClaim":"one atomic reason","citedEvidenceIds":["ev_001"],"supportAttackAssessment":"overturned|weakened|survives|unaddressed","addressedSupportEvidenceIds":["ev_001"],"suggestedSearchQueries":["..."]}',
    roleFocus: [
      'Check whether the challenge is materially supported by evidence gaps, contradiction, source weakness, timeliness problems, multimedia provenance, debunking, or reasoning flaws.',
      'Reject duplicates even if wording differs but the substance is already in the indictment room.',
      'Be conservative: admission requires material risk, not a trivial caveat.',
      'Verify whether the challenger actually addressed required strong-support evidence; do not accept a claimed falsification status without evidence-grounded reasoning.',
    ],
  },
  severity_assessor: {
    id: 'severity_assessor_v1',
    objective: 'Score how damaging an admitted challenge would be to final truthfulness if the challenge is valid.',
    outputContract: '{"confidenceScore":0-100,"challengeSeverityScore":0-100,"severityScore":0-100,"reasonClaim":"one atomic severity reason","citedEvidenceIds":["ev_001"]}',
    roleFocus: [
      'High severity: direct contradiction by primary/authoritative evidence, false number/entity/time, proven manipulation, credible debunking, or collapsed causal chain.',
      'Medium severity: unresolved primary-source gap or material ambiguity that affects the core claim.',
      'Low severity: peripheral caveats that do not materially change the claim truthfulness.',
    ],
  },
  final_aggregator: {
    id: 'final_aggregator_v1',
    objective: 'Produce the final event-level Truth Score from prior support, admitted challenge validity/severity/risk, and model disagreement.',
    outputContract: '{"confidenceScore":0-100,"finalScore":0-100,"summaryReasonClaim":"one atomic event-level reason","reasonClaim":"same or shorter reason","citedEvidenceIds":["ev_001"]}',
    roleFocus: [
      'Only this role may output final Truth Score.',
      'High prior support can still be lowered by high validity × high severity indictment risk.',
      'If model disagreement or severe unresolved challenges exist, avoid extreme scores and explain uncertainty.',
      'Do not average away important dissent; preserve conflicts in the reason.',
    ],
  },
};


export function promptRegistrySummary() {
  return {
    version: PROMPT_REGISTRY_VERSION,
    metaVerdictSchemaVersion: META_VERDICT_SCHEMA_VERSION,
    modelAgnostic: true,
    roles: Object.fromEntries(Object.entries(ROLE_DEFINITIONS).map(([role, definition]) => [role, {
      promptId: definition.id,
      objective: definition.objective,
      outputContract: definition.outputContract,
    }])),
    qualityChecklist: QUALITY_CHECKLIST,
    scoreSemantics: SCORE_SEMANTICS,
  };
}

export function getPromptDefinition(role) {
  return ROLE_DEFINITIONS[normalizeRole(role)] || ROLE_DEFINITIONS.verifier;
}

export function buildSystemPrompt(role = 'verifier') {
  const definition = getPromptDefinition(role);
  return [
    COMMON_SYSTEM,
    `Prompt registry: ${PROMPT_REGISTRY_VERSION}`,
    `Role prompt: ${definition.id}`,
    `Role objective: ${definition.objective}`,
    `Global evidence checklist:\n- ${QUALITY_CHECKLIST.join('\n- ')}`,
    `Score semantics: ${JSON.stringify(SCORE_SEMANTICS)}`,
  ].join('\n\n');
}

export function buildRolePrompt(role, context = {}) {
  const normalizedRole = normalizeRole(role);
  const definition = getPromptDefinition(normalizedRole);
  const sections = [
    `Role: ${normalizedRole}`,
    `Prompt ID: ${definition.id}`,
    `Output JSON contract: ${definition.outputContract}`,
  ];
  if (definition.roleFocus?.length) sections.push(`Role focus:\n- ${definition.roleFocus.join('\n- ')}`);
  sections.push(renderContext(normalizedRole, context));
  return sections.filter(Boolean).join('\n\n');
}

export function buildPromptBundle(role, context = {}) {
  const normalizedRole = normalizeRole(role);
  const definition = getPromptDefinition(normalizedRole);
  return {
    role: normalizedRole,
    promptId: definition.id,
    promptVersion: PROMPT_REGISTRY_VERSION,
    schemaVersion: normalizedRole.startsWith('claim_') ? 'claim_extraction_schema_v2.0.0' : META_VERDICT_SCHEMA_VERSION,
    system: buildSystemPrompt(normalizedRole),
    user: buildRolePrompt(normalizedRole, context),
  };
}

export function promptMetadata(role) {
  const normalizedRole = normalizeRole(role);
  const definition = getPromptDefinition(normalizedRole);
  return {
    role: normalizedRole,
    promptId: definition.id,
    promptVersion: PROMPT_REGISTRY_VERSION,
    schemaVersion: normalizedRole.startsWith('claim_') ? 'claim_extraction_schema_v2.0.0' : META_VERDICT_SCHEMA_VERSION,
  };
}

export function normalizeRole(role = 'verifier') {
  if (role === 'verifier_a' || role === 'verifier_b') return 'verifier';
  if (role === 'rebutter') return 'rebuttal_reviewer';
  if (role === 'challenger') return 'challenger';
  if (role === 'final_aggregator') return 'final_aggregator';
  if (role === 'severity_assessor') return 'severity_assessor';
  if (role === 'juror') return 'juror';
  if (String(role).startsWith('v3_challenger')) return 'challenger';
  if (String(role).startsWith('v3_juror')) return 'juror';
  if (String(role).startsWith('v3_severity_assessor')) return 'severity_assessor';
  if (String(role).startsWith('v3_final_aggregator')) return 'final_aggregator';
  return role;
}

function renderContext(role, context) {
  if (role === 'claim_extractor') {
    return `Input:\n${context.inputText || ''}\n\nRequirements:\n- Keep each Claim atomic and externally verifiable.\n- Return semantically aligned textZh and textEn for the same Claim.\n- Preserve every entity, number, date, location, negation, and causal relation across both variants.\n- Classify claimMode and knowledgeDomain.\n- Put stable cross-language facts into invariantSlots.`;
  }
  if (role === 'verifier') {
    return `Claim:\n${context.claim?.text || ''}\n\nEvidence Room:\n${json(activeEvidenceRoomView(context.evidenceRoom))}`;
  }
  if (role === 'challenger') {
    return `Claim anchor:\n${context.claim?.text || ''}\n\nEvidence Room:\n${json(activeEvidenceRoomView(context.evidenceRoom))}\n\nExisting indictments to avoid:\n${json(context.existingIndictments || context.pendingItem?.existingIndictments || [])}\n\nPending item:\n${json(context.pendingItem || {})}`;
  }
  if (role === 'rebuttal_reviewer') {
    return `Claim:\n${context.claim?.text || ''}\n\nChallenge:\n${json(context.challenge || context.pendingItem || {})}\n\nEvidence Room:\n${json(activeEvidenceRoomView(context.evidenceRoom))}`;
  }
  if (role === 'juror') {
    return `Claim anchor:\n${context.claim?.text || ''}\n\nCandidate challenge:\n${context.pendingItem?.challengeText || context.challenge?.text || ''}\n\nExisting indictment room:\n${json(context.pendingItem?.existingIndictments || [])}\n\nEvidence Room:\n${json(activeEvidenceRoomView(context.evidenceRoom))}\n\nPending item:\n${json(context.pendingItem || {})}`;
  }
  if (role === 'severity_assessor') {
    return `Claim anchor:\n${context.claim?.text || ''}\n\nAdmitted indictment entry:\n${json(context.pendingItem?.entry || context.entry || context.pendingItem || {})}\n\nEvidence Room:\n${json(activeEvidenceRoomView(context.evidenceRoom))}`;
  }
  if (role === 'final_aggregator') {
    return `Event claim anchor:\n${context.claim?.text || ''}\n\nFinal aggregation materials:\n${json(context.pendingItem || {})}\n\nEvidence Room snapshot:\n${json(activeEvidenceRoomView(context.evidenceRoom))}`;
  }
  return `Context:\n${json(context)}`;
}

function activeEvidenceRoomView(room = {}) {
  const { rejectedEvidence: _rejected, quarantinedEvidence: _quarantined, ...active } = room || {};
  return active;
}

function json(value) {
  return JSON.stringify(value ?? {}, null, 2);
}
