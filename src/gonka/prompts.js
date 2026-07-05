export function systemPrompt() {
  return 'You are part of Gonka Truth Agent. Use only the provided Evidence Room. Do not assume the claim is true or false. Return valid JSON only.';
}

export function claimExtractionPrompt(inputText) {
  return `Extract 1-3 externally verifiable factual claims from the input. Filter opinions, emotions, predictions, and unverifiable statements. Return JSON: {"claims":[{"text":"...","category":"event|number|quote|causal|identity|other","importance":"high|medium|low"}]}\n\nInput:\n${inputText}`;
}

export function challengePrompt(claim, evidenceRoom) {
  return `In a neutral adversarial way, identify concrete evidence gaps, conflicts, ambiguity, or counter-evidence paths that may affect whether the claim holds. Do not invent sources outside the Evidence Room. Return JSON: {"challenges":[{"text":"...","failureMode":"time|number|source|quote|causal|semantic|identity|other","severity":0.0,"plausibility":0.0,"evidenceGap":0.0,"requiredEvidence":["..."],"citedEvidenceIds":["ev_001"]}]}\n\nClaim:\n${claim.text}\n\nEvidence Room:\n${JSON.stringify(evidenceRoom, null, 2)}`;
}

export function rebuttalPrompt(claim, challenge, evidenceRoom) {
  return `Review the challenge neutrally using only the Evidence Room. Decide whether the challenge is dismissed, supported, or still uncertain. Return JSON: {"position":"dismiss|support|uncertain","reasoning":"...","citedEvidenceIds":["ev_001"],"confidence":0.0}\n\nClaim:\n${claim.text}\n\nChallenge:\n${challenge.text}\n\nEvidence Room:\n${JSON.stringify(evidenceRoom, null, 2)}`;
}

export function aggregationPrompt(claimReport) {
  return `Summarize the verification result in concise user-facing language. Return JSON: {"summary":"...","whyNotHigher":["..."],"whyNotLower":["..."]}\n\nClaim report:\n${JSON.stringify(claimReport, null, 2)}`;
}
