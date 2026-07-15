export function createInitialState() {
  return {
    health: null, language: typeof localStorage !== 'undefined' && localStorage.getItem('gta-language') === 'en' ? 'en' : 'zh',
    task: { id: null, status: 'idle', currentStage: null, createdAt: null, startedAt: null, completedAt: null, progress: {} },
    connectionStatus: 'idle', activeClaimId: 'all', roundPageByClaim: {}, claims: {}, models: {}, participants: [], v3Protocol: {}, evidences: {}, challengeRounds: {}, indictments: {}, inferenceSteps: {},
    rejections: [], activities: [], finalResult: null, warnings: [], degradationStatus: null, reliabilityStatus: null, compliance: null,
    report: null, reportUrls: null, lastEventId: null, seenEventIds: new Set(), inputType: 'text', inputText: '', inputUrl: '', budgetMode: 'medium', error: null,
  };
}
