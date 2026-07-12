export function createInitialState() {
  return {
    health: null, language: typeof localStorage !== 'undefined' && localStorage.getItem('gta-language') === 'en' ? 'en' : 'zh',
    task: { id: null, status: 'idle', currentStage: null, createdAt: null, startedAt: null, completedAt: null, progress: {} },
    connectionStatus: 'idle', activeClaimId: 'all', claims: {}, models: {}, evidences: {}, challengeRounds: {}, indictments: {},
    rejections: [], activities: [], finalResult: null, warnings: [], degradationStatus: null, reliabilityStatus: null,
    report: null, reportUrls: null, lastEventId: null, seenEventIds: new Set(), inputText: '', error: null,
  };
}
