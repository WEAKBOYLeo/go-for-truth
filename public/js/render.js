import { t } from './language.js';
import { judgeSeatLetter, roundPhase, seatStage, selectRoundPage } from './roundNavigation.js';

const STAGES = {
  zh: {
    normalize_input: '整理输入', extract_claims: '提取事实声明', claim_total: '处理 Claim', query_plan: '规划证据检索', evidence_room: '建立证据卷宗', information_screening: '信息筛选', follow_up_information_screening: '后续信息筛选',
    verifier_and_challenge: '独立验证与初步质疑', rebuttals: '证据辩护', follow_up_search: '补充证据检索', v3_challenge_jury: '质疑与双陪审',
    severity: '争议严重性评估', final_aggregation: '模型终审', anchor: '审计锚定', report_write: '生成报告',
  },
  en: {
    normalize_input: 'Normalize input', extract_claims: 'Extract claims', claim_total: 'Process claim', query_plan: 'Plan retrieval', evidence_room: 'Build evidence docket', information_screening: 'Information screening', follow_up_information_screening: 'Follow-up information screening',
    verifier_and_challenge: 'Independent verification', rebuttals: 'Evidence rebuttal', follow_up_search: 'Follow-up search', v3_challenge_jury: 'Challenge and jury',
    severity: 'Dispute severity', final_aggregation: 'Final aggregation', anchor: 'Audit anchor', report_write: 'Write report',
  },
};

const STAGE_GROUPS = [
  { id: 'intake', zh: '受理', en: 'Intake', stages: ['normalize_input'] },
  { id: 'claims', zh: '提取事实', en: 'Claims', stages: ['extract_claims', 'claim_total'] },
  { id: 'evidence', zh: '证据检索', en: 'Evidence', stages: ['query_plan', 'evidence_room', 'follow_up_search'] },
  { id: 'hearing', zh: '对抗核验', en: 'Hearing', stages: ['verifier_and_challenge', 'rebuttals', 'v3_challenge_jury', 'severity'] },
  { id: 'verdict', zh: '合议终审', en: 'Verdict', stages: ['final_aggregation'] },
  { id: 'audit', zh: '审计存证', en: 'Audit', stages: ['anchor', 'report_write'] },
];

const EVENT_LABELS = {
  zh: {
    'task.created': '案件已创建', 'task.started': '庭审开始', 'task.completed': '核验完成', 'task.failed': '任务失败', 'task.warning': '可靠性提示',
    'stage.started': '阶段开始', 'stage.completed': '阶段完成', 'stage.failed': '阶段失败', 'stage.timeout': '阶段超时',
    'claim.extracted': '提取 Claim', 'claim.started': '处理 Claim', 'claim.completed': 'Claim 完成', 'claim.failed': 'Claim 失败',
    'search.started': '开始检索', 'search.completed': '检索完成', 'search.failed': '检索失败', 'evidence.added': '证据入卷', 'evidence.rejected': '信息筛选驳回',
    'model.role_assigned': '席位分配', 'model.call_started': '模型调用', 'model.call_completed': '调用完成', 'model.call_failed': '调用失败',
    'challenge.proposed': '质疑提出', 'challenge.self_vetoed': '自我否决', 'challenge.gave_up': '放弃质疑', 'jury.verdict': '陪审意见', 'challenge.admitted': '争议准入',
    'challenge.jury_rejected': '陪审驳回', 'challenge.duplicate_rejected': '重复质疑', 'challenge.cycle_limit_reached': '达到强度上限', 'severity.model_scored': '严重性评分',
    'final_aggregation.model_scored': '终审意见', 'truth_score.ready': '判决就绪', 'report.ready': '报告签署',
  },
  en: {
    'task.created': 'Case created', 'task.started': 'Hearing started', 'task.completed': 'Verification completed', 'task.failed': 'Task failed', 'task.warning': 'Reliability notice',
    'stage.started': 'Stage started', 'stage.completed': 'Stage completed', 'stage.failed': 'Stage failed', 'stage.timeout': 'Stage timeout',
    'claim.extracted': 'Claim extracted', 'claim.started': 'Claim started', 'claim.completed': 'Claim completed', 'claim.failed': 'Claim failed',
    'search.started': 'Search started', 'search.completed': 'Search completed', 'search.failed': 'Search failed', 'evidence.added': 'Evidence filed', 'evidence.rejected': 'Screening rejected',
    'model.role_assigned': 'Seat assigned', 'model.call_started': 'Model call', 'model.call_completed': 'Call completed', 'model.call_failed': 'Call failed',
    'challenge.proposed': 'Challenge proposed', 'challenge.self_vetoed': 'Self-vetoed', 'challenge.gave_up': 'Challenge abandoned', 'jury.verdict': 'Jury opinion', 'challenge.admitted': 'Dispute admitted',
    'challenge.jury_rejected': 'Jury rejected', 'challenge.duplicate_rejected': 'Duplicate challenge', 'challenge.cycle_limit_reached': 'Intensity limit reached', 'severity.model_scored': 'Severity scored',
    'final_aggregation.model_scored': 'Final opinion', 'truth_score.ready': 'Verdict ready', 'report.ready': 'Report signed',
  },
};

export function renderAll(state) {
  const toggle = byId('language-toggle');
  const hasCase = Boolean(state.task.id);
  const running = Boolean(hasCase && ['queued', 'running'].includes(state.task.status));
  document.body.classList.toggle('has-case', hasCase);
  toggle.disabled = running;
  toggle.title = running ? (state.language === 'zh' ? '任务运行时锁定输出语言' : 'Output language is locked while a task is running') : '';
  for (const input of document.querySelectorAll('[name="challenge-intensity"]')) input.disabled = running;
  renderHealth(state);
  renderWarnings(state);
  renderSummary(state);
  renderClaims(state);
  renderModels(state);
  renderChallenge(state);
  renderIndictments(state);
  renderEvidence(state);
  renderActivities(state);
  renderInferenceSteps(state);
  renderFinal(state);
}

export function renderHealth(state) {
  const health = byId('health-status');
  const mode = byId('run-mode');
  const healthy = Boolean(state.health);
  health.textContent = healthy ? t(state.language, 'online') : state.error?.health ? t(state.language, 'offline') : t(state.language, 'checking');
  health.className = `badge ${healthy ? 'success' : state.error?.health ? 'danger' : 'neutral'}`;

  const reportMode = state.report?.runMode;
  const compliance = state.report?.compliance?.status || state.compliance?.status;
  const isLive = reportMode === 'gonka_live' && compliance === 'compliant';
  mode.textContent = isLive ? 'Gonka Live · Compliant' : reportMode === 'gonka_partial' ? 'Gonka Partial' : state.health?.runtimeProfile === 'competition' && state.health?.competitionReady ? 'Competition Ready' : state.health?.runMode || '--';
  mode.className = `badge status-button ${isLive ? 'success' : /mock|debug|partial|routing|not ready/i.test(mode.textContent) || state.health?.competitionReady === false && state.health?.runtimeProfile === 'competition' ? 'warning' : healthy ? 'success' : 'neutral'}`;
  mode.title = compliance ? `${state.language === 'zh' ? '合规状态' : 'Compliance'}: ${compliance}` : state.language === 'zh' ? '当前运行模式' : 'Current run mode';

  const context = byId('case-context');
  context.hidden = !state.task.id;
  if (state.task.id) {
    byId('header-case-id').textContent = caseLabel(state.task.id);
    byId('header-stage').textContent = stageLabel(state, state.task.currentStage) || taskStatusLabel(state.task.status, state.language);
  }
}

export function renderWarnings(state) {
  const panel = byId('warning-panel');
  const reasons = [
    ...(state.error?.message ? [state.error.message] : []),
    ...(state.reliabilityStatus?.reasons || []),
    ...(state.degradationStatus?.v3ProtocolDegradations || []).map((item) => `${state.language === 'zh' ? '协议降级' : 'Protocol degradation'}: ${item}`),
    ...(state.warnings || []).map((item) => item.message || item.reason || String(item)),
  ].filter(Boolean);
  panel.hidden = reasons.length === 0;
  replace(panel, reasons.slice(-8).map((reason) => el('p', { text: reason })));
}

export function renderSummary(state) {
  const panel = byId('task-summary');
  const running = Boolean(state.task.id);
  panel.hidden = !running;
  byId('workspace').hidden = !running;
  byId('evidence-section').hidden = !running;
  if (!running) return;

  const zh = state.language === 'zh';
  const progress = state.task.progress || {};
  const claimTotal = progress.claimsTotal || Object.keys(state.claims).length;
  const claimDone = progress.claimsCompleted || countStatus(state.claims, 'completed');
  const stageGroup = currentStageGroup(state.task.currentStage);
  const stageIndex = Math.max(0, STAGE_GROUPS.findIndex((group) => group.id === stageGroup));
  const failedStage = [...state.activities].reverse().find((item) => item.type === 'stage.failed' || item.type === 'stage.timeout')?.stage;
  const failedGroup = failedStage ? currentStageGroup(failedStage) : null;

  const top = el('div', { class: 'docket-topline' }, [
    docketStat(zh ? '案号' : 'Case', caseLabel(state.task.id), 'case-number'),
    docketStat(zh ? '状态' : 'Status', taskStatusLabel(state.task.status, state.language)),
    docketStat(zh ? '当前阶段' : 'Current stage', stageLabel(state, state.task.currentStage) || (zh ? '排队中' : 'Queued')),
    docketStat('Claim', `${claimDone} / ${claimTotal}`),
    docketStat(zh ? '已运行' : 'Elapsed', elapsedTime(state.task.startedAt || state.task.createdAt), 'elapsed-stat'),
  ]);

  const stepper = el('div', { class: 'stage-stepper', role: 'list', 'aria-label': zh ? '核验阶段' : 'Verification stages' }, STAGE_GROUPS.map((group, index) => {
    const failed = failedGroup === group.id;
    const completed = state.task.status === 'completed' || index < stageIndex;
    const current = !failed && state.task.status !== 'completed' && index === stageIndex;
    const className = failed ? 'failed' : completed ? 'complete' : current ? 'current' : '';
    return el('div', { class: `stage-step ${className}`, role: 'listitem' }, [
      el('span', { class: 'stage-dot', text: failed ? '!' : completed ? '✓' : String(index + 1) }),
      el('span', { text: group[state.language] }),
    ]);
  }));

  const counters = el('p', { class: 'summary-counters' }, [
    el('span', { text: `${zh ? '证据' : 'Evidence'} ${progress.evidenceCount ?? Object.keys(state.evidences).length}` }),
    el('span', { text: `${zh ? '争议项' : 'Disputes'} ${progress.indictmentCount ?? Object.keys(state.indictments).length}` }),
    el('span', { text: `${zh ? '驳回' : 'Rejected'} ${progress.rejectionCount ?? state.rejections.length}` }),
    el('span', { text: `${zh ? '模型调用' : 'Model calls'} ${progress.modelCallCount || Object.keys(state.inferenceSteps || {}).length}` }),
    el('span', { text: `${zh ? '质疑强度' : 'Challenge intensity'} ${String(state.budgetMode || 'medium').toUpperCase()}` }),
  ]);

  replace(panel, [top, stepper, counters]);
  const connection = byId('connection-status');
  connection.textContent = connectionLabel(state.connectionStatus, state.language);
  connection.className = `badge ${state.connectionStatus === 'connected' ? 'success' : state.connectionStatus === 'reconnecting' ? 'warning' : 'neutral'}`;
}

export function renderElapsed(state) {
  if (!['queued', 'running'].includes(state.task.status)) return;
  const value = byId('task-summary')?.querySelector('.elapsed-stat strong');
  if (value) value.textContent = elapsedTime(state.task.startedAt || state.task.createdAt);
}

export function renderClaims(state) {
  const nav = byId('claim-tabs');
  const claims = Object.values(state.claims).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  nav.hidden = claims.length === 0;
  if (!claims.length) return;
  const zh = state.language === 'zh';
  const all = el('button', { class: state.activeClaimId === 'all' ? 'active' : '', type: 'button' }, [
    el('span', { class: 'claim-code', text: `CASE FILE · ${String(claims.length).padStart(2, '0')}` }),
    el('span', { class: 'claim-copy', text: zh ? '全部事实声明' : 'All factual claims' }),
    el('span', { class: 'claim-meta', text: `${Object.keys(state.evidences).length} ${zh ? '项证据' : 'evidence items'}` }),
  ]);
  all.dataset.claimId = 'all';
  const buttons = claims.map((claim, index) => {
    const evidenceCount = Object.values(state.evidences).filter((item) => item.claimId === claim.id).length;
    const disputeCount = Object.values(state.indictments).filter((item) => item.claimId === claim.id).length;
    const button = el('button', { class: state.activeClaimId === claim.id ? 'active' : '', type: 'button' }, [
      el('span', { class: 'claim-code', text: `CLAIM ${String(index + 1).padStart(2, '0')}` }),
      el('span', { class: 'claim-copy', text: claim.text || (zh ? '待提取原文' : 'Pending claim text') }),
      el('span', { class: 'claim-meta', text: `${statusDot(claim.status)} ${claimStatusLabel(claim.status, state.language)} · ${evidenceCount} ${zh ? '证据' : 'evidence'} · ${disputeCount} ${zh ? '争议' : 'disputes'}` }),
    ]);
    button.dataset.claimId = claim.id;
    return button;
  });
  replace(nav, [all, ...buttons]);
}

export function renderModels(state) {
  const container = byId('model-seats');
  const zh = state.language === 'zh';
  const participants = stableParticipants(state);
  const round = latestRound(state);
  const selfThreshold = state.v3Protocol?.selfVetoThreshold ?? 58;
  const stageMode = seatStage(state.task.currentStage, state.task.status);
  const defenseStarted = Number(round?.challengerSelfScore) >= selfThreshold && !['self_vetoed', 'challenger_gave_up'].includes(round?.outcome);

  replace(container, participants.map((participant, index) => {
    const live = Object.values(state.models).find((model) => sameSeat(model.label, participant.label)) || {};
    const isChallenger = Boolean(round && sameSeat(round.challenger?.label || round.challengerModel, participant.label));
    const defense = round?.jurors?.find((juror) => sameSeat(juror.model?.label, participant.label));
    const severityActivity = latestModelActivity(state, participant.label, 'severity.model_scored');
    const finalActivity = latestModelActivity(state, participant.label, 'final_aggregation.model_scored');
    const stageStep = latestModelStep(state, participant, state.task.currentStage);

    let role = 'waiting';
    let roleText = zh ? '待命' : 'Standby';
    let roleKind = 'neutral';
    let status = zh ? '等待 Claim 与角色分配' : 'Waiting for claim and role';
    let scoreLabel = zh ? '阶段评分' : 'Stage score';
    let score = '--';
    let requestId = stageStep?.requestId || live.requestId;

    if (stageMode === 'hearing' && round) {
      role = isChallenger ? 'challenger' : 'defender';
      roleText = isChallenger ? (zh ? '质疑者' : 'Challenger') : (zh ? '辩护者' : 'Defender');
      roleKind = isChallenger ? 'warning' : 'info';
      status = isChallenger
        ? round.outcome ? (zh ? '质疑已完成' : 'Challenge completed') : (zh ? '正在提出质疑' : 'Preparing challenge')
        : !defenseStarted ? (zh ? '等待质疑通过自评' : 'Waiting for challenge self-review')
        : defense?.confidenceScore !== undefined ? (zh ? '辩护意见已提交' : 'Defense opinion submitted')
        : (zh ? '等待辩护' : 'Waiting to defend');
      scoreLabel = isChallenger ? (zh ? '自评分' : 'Self score') : (zh ? '质疑成立度' : 'Challenge validity');
      score = isChallenger ? round?.challengerSelfScore ?? '--' : defense?.confidenceScore ?? '--';
      requestId = isChallenger ? round?.challengerRequestId || requestId : defense?.requestId || requestId;
    } else if (stageMode === 'severity') {
      roleText = zh ? '评估者' : 'Assessor';
      roleKind = 'info';
      status = severityActivity ? (zh ? '严重性意见已提交' : 'Severity opinion submitted') : live.role === 'severity_assessor' ? (zh ? '严重性评估中' : 'Assessing severity') : (zh ? '等待严重性评估' : 'Waiting for severity review');
      scoreLabel = zh ? '严重性评分' : 'Severity score';
      score = severityActivity?.payload?.modelScore ?? '--';
      requestId = severityActivity?.payload?.requestId || requestId;
    } else if (stageMode === 'final') {
      roleText = zh ? '终审模型' : 'Final judge';
      roleKind = 'running';
      status = finalActivity ? (zh ? '终审意见已提交' : 'Final opinion submitted') : live.role === 'final_aggregator' ? (zh ? '终审中' : 'Final review in progress') : (zh ? '等待终审' : 'Waiting for final review');
      scoreLabel = 'Truth Score';
      score = finalActivity?.payload?.finalScore ?? '--';
      requestId = finalActivity?.payload?.requestId || requestId;
    } else if (stageMode === 'complete') {
      roleText = zh ? '已完成' : 'Completed';
      roleKind = 'success';
      status = finalActivity ? (zh ? '终审意见已提交' : 'Final opinion submitted') : (zh ? '核验已完成' : 'Verification completed');
      scoreLabel = 'Truth Score';
      score = finalActivity?.payload?.finalScore ?? '--';
      requestId = finalActivity?.payload?.requestId || requestId;
    }

    return el('article', { class: `card model-card ${role}` }, [
      el('div', { class: 'seat-heading' }, [
        el('div', {}, [
          el('span', { class: 'seat-code', text: `JUDGE ${String.fromCharCode(65 + index)}` }),
          el('h3', { class: 'model-name', text: displayModelName(participant.model || participant.modelId) }),
        ]),
        badge(roleText, roleKind),
      ]),
      el('div', { class: 'model-meta' }, [
        modelMeta(zh ? '当前状态' : 'Current status', status),
        modelMeta('Claim', stageMode === 'hearing' ? round?.claimId || live.claimId || '--' : live.claimId || '--'),
        modelMeta(scoreLabel, score),
        modelMeta('Request ID', requestId || (zh ? '不可用' : 'Unavailable'), true),
      ]),
    ]);
  }));
}

export function renderChallenge(state) {
  const panel = byId('challenge-panel');
  const zh = state.language === 'zh';
  const allRounds = Object.values(state.challengeRounds);
  const hearingClaimId = state.activeClaimId === 'all'
    ? allRounds.at(-1)?.claimId || Object.values(state.claims)[0]?.id
    : state.activeClaimId;
  const rounds = allRounds.filter((item) => item.claimId === hearingClaimId);
  const page = selectRoundPage(rounds, state.roundPageByClaim?.[hearingClaimId]);
  const round = page.round;
  const claim = currentHearingClaim(state, round?.claimId || hearingClaimId);
  const claimIndex = Object.values(state.claims).sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).findIndex((item) => item.id === claim?.id);
  const selfThreshold = state.v3Protocol?.selfVetoThreshold ?? 58;
  const juryThreshold = state.v3Protocol?.juryAdmissionThreshold ?? 62;

  const claimBlock = el('article', { class: 'claim-extraction-node' }, [
    el('div', { class: 'hearing-label' }, [
      el('div', {}, [el('span', { class: 'flow-step', text: zh ? '步骤 1 · CLAIM 提取' : 'Step 1 · Claim extraction' }), el('h3', { text: claim ? `CLAIM ${String(Math.max(0, claimIndex) + 1).padStart(2, '0')}` : (zh ? '等待 Claim' : 'Waiting for claim') })]),
      badge(claim ? (zh ? '已提取' : 'Extracted') : (zh ? '处理中' : 'Processing'), claim ? 'success' : 'neutral'),
    ]),
    el('blockquote', { class: 'claim-document', text: claim?.text || (zh ? '系统正在从原始陈述中提取可独立核验的事实声明。' : 'The system is extracting independently verifiable factual claims.') }),
    claim ? el('p', { class: 'meta', text: `${zh ? '类型' : 'Type'}: ${claim.claimType || 'current_news'} · ${zh ? '模式' : 'Mode'}: ${claim.claimMode || 'current_event'} · ${zh ? '知识域' : 'Domain'}: ${claim.knowledgeDomain || 'news'} · ${zh ? '时间基准' : 'Reference'}: ${claim.referenceTime || '--'} · ${zh ? '可核验性' : 'Checkability'}: ${claim.checkability ?? '--'} · ID: ${claim.id}` }) : null,
  ]);

  if (!round) {
    replace(panel, [el('div', { class: 'round-flow' }, [claimBlock, emptyState(zh ? 'Claim 提取完成后进入质疑环节。' : 'The challenge stage starts after claim extraction.')])]);
    return;
  }

  const challengerLabel = round.challenger?.label || round.challengerModel;
  const challenger = participantForLabel(state, challengerLabel);
  const phase = roundPhase(round, selfThreshold);
  const roundHeader = el('header', { class: 'round-module-header' }, [
    el('div', {}, [
      el('span', { class: 'flow-step', text: zh ? '本轮对抗 · 步骤 2–4' : 'Current round · Steps 2–4' }),
      el('h3', { text: `${zh ? '第' : 'Round '}${page.index + 1}${zh ? '轮' : ''} · JUDGE ${judgeSeatLetter(challengerLabel)}` }),
    ]),
    badge(round.outcome ? outcomeLabel(round.outcome, state.language) : roundPhaseLabel(phase, state.language), round.outcome ? 'neutral' : 'running'),
  ]);
  const selfScore = Number(round.challengerSelfScore);
  const selfScored = Number.isFinite(selfScore);
  const gaveUp = round.outcome === 'challenger_gave_up';
  const selfPassed = !gaveUp && selfScored && selfScore >= selfThreshold;
  const challenge = el('article', { class: 'hearing-node challenge-node' }, [
    el('div', { class: 'hearing-label' }, [
      el('div', {}, [el('span', { class: 'flow-step', text: zh ? '步骤 2 · 提出质疑' : 'Step 2 · Challenge' }), el('h3', { text: `${displayModelName(challenger?.model || challenger?.modelId)} ${phase === 'challenge' ? (zh ? '正在生成质疑' : 'is preparing a challenge') : (zh ? '已提出质疑' : 'submitted a challenge')}` })]),
      badge(`JUDGE ${judgeSeatLetter(challengerLabel)}`, 'warning'),
    ]),
    el('p', { class: 'challenge-copy', text: round.challengeText || (zh ? '质疑生成中…' : 'Challenge is being prepared…') }),
    round.challengerReason ? el('p', { class: 'meta', text: `${zh ? '质疑依据' : 'Challenge basis'}: ${round.challengerReason}` }) : null,
  ]);

  const selfGate = el('article', { class: `self-gate ${selfPassed ? 'passed' : selfScored || gaveUp ? 'rejected' : ''}` }, [
    el('div', {}, [el('span', { class: 'flow-step', text: zh ? '步骤 3 · 质疑者自评' : 'Step 3 · Self-review' }), el('h3', { text: zh ? '是否进入双辩护' : 'Advance to dual defense?' })]),
    el('div', { class: 'gate-score', text: selfScored ? `${selfScore} / 100` : '--' }),
    badge(gaveUp ? (zh ? '无独立新质疑，主动放弃' : 'No distinct challenge; abandoned') : !selfScored ? (zh ? '等待质疑生成' : 'Waiting for challenge') : selfPassed ? (zh ? `自评通过（≥ ${selfThreshold}）` : `Passed (≥ ${selfThreshold})`) : (zh ? `自评未通过（< ${selfThreshold}）` : `Rejected (< ${selfThreshold})`), !selfScored && !gaveUp ? 'neutral' : selfPassed ? 'success' : 'danger'),
  ]);

  const expectedDefenders = stableParticipants(state).filter((item) => !sameSeat(item.label, challengerLabel));
  const juryGrid = el('div', { class: 'defense-stage' }, [
    el('div', { class: 'defense-stage-heading' }, [el('span', { class: 'flow-step', text: zh ? '步骤 4 · 双辩护' : 'Step 4 · Dual defense' }), el('p', { class: 'muted', text: zh ? `两位辩护者分别判断质疑是否成立；质疑成立度低于 ${juryThreshold} 表示辩护通过。` : `Each defender assesses challenge validity; a score below ${juryThreshold} means the defense passes.` })]),
    el('div', { class: 'jury-grid' }, expectedDefenders.slice(0, 2).map((participant, index) => {
      const jury = round.jurors?.find((item) => sameSeat(item.model?.label, participant.label)) || round.jurors?.[index];
      const score = Number(jury?.confidenceScore);
      const scored = Number.isFinite(score);
      const defensePassed = scored && score < juryThreshold && !jury?.isDuplicate;
      const waitingForSelf = !selfScored && !gaveUp;
      const blocked = gaveUp || (selfScored && !selfPassed);
      return el('article', { class: `card jury-card defender-card ${defensePassed ? 'defense-passed' : scored ? 'defense-failed' : ''}` }, [
        el('div', { class: 'hearing-label' }, [
          el('div', {}, [el('span', { class: 'seat-code', text: `${zh ? '辩护者' : 'DEFENDER'} ${String.fromCharCode(65 + index)}` }), el('h3', { text: displayModelName(participant.model || participant.modelId) })]),
          badge(waitingForSelf ? (zh ? '等待自评' : 'Waiting for self-review') : blocked ? (zh ? '未启动' : 'Not started') : !scored ? (zh ? '等待意见' : 'Waiting') : jury.isDuplicate ? (zh ? '重复，建议驳回' : 'Duplicate') : defensePassed ? (zh ? '辩护通过' : 'Defense passed') : (zh ? '辩护未通过' : 'Defense failed'), waitingForSelf || blocked || !scored ? 'neutral' : defensePassed || jury.isDuplicate ? 'success' : 'danger'),
        ]),
        el('div', { class: 'defense-score' }, [el('span', { text: zh ? '质疑成立度' : 'Challenge validity' }), el('strong', { text: scored ? `${score} / 100` : '--' })]),
        el('p', { class: 'jury-reason', text: waitingForSelf ? (zh ? '质疑生成并完成自评后进入双辩护。' : 'Dual defense starts after the challenge completes self-review.') : blocked ? (zh ? '质疑者自评未通过，本轮不进入辩护。' : 'The challenge failed self-review; defense was not started.') : jury?.reasonClaim || (zh ? '尚未提交辩护理由。' : 'No defense reason submitted yet.') }),
        el('p', { class: 'meta credential', text: `Request ID: ${jury?.requestId || (zh ? '不可用' : 'unavailable')}` }),
      ]);
    })),
  ]);

  const outcome = round.outcome || round.status;
  const admission = el('div', { class: 'admission-block' }, [
    el('span', { class: 'flow-step', text: zh ? '步骤 5 · 最终准入结论' : 'Step 5 · Admission decision' }),
    el('span', { class: 'admission-stamp', text: round.outcome ? outcomeLabel(outcome, state.language) : (zh ? '等待本轮裁决' : 'Waiting for round decision') }),
    el('p', { class: 'muted', text: zh ? '只有自评通过且双辩护综合后达到准入阈值，质疑才进入争议事项；采纳不等同于 Claim 已被反驳。' : 'A challenge enters disputed matters only after passing self-review and dual defense. Admission does not mean the claim is refuted.' }),
  ]);

  const previousRound = rounds[page.index - 1];
  const nextRound = rounds[page.index + 1];
  const viewingLatest = page.index === page.total - 1;
  const pagination = el('nav', { class: 'round-pagination', 'aria-label': zh ? '质疑轮次翻页' : 'Challenge round pagination' }, [
    el('button', {
      class: 'round-page-button', type: 'button', text: '←',
      title: zh ? '上一轮' : 'Previous round', 'aria-label': zh ? '上一轮' : 'Previous round',
      'data-round-claim': hearingClaimId, 'data-round-target': previousRound?.round,
      disabled: previousRound ? undefined : '',
    }),
    el('div', { class: 'round-page-center' }, [
      el('span', { class: 'round-page-indicator', text: zh ? `第 ${page.index + 1} / ${page.total} 轮` : `Round ${page.index + 1} / ${page.total}` }),
      !viewingLatest ? el('button', { class: 'round-live-button', type: 'button', text: zh ? `最新：第 ${page.total} 轮` : `Latest: round ${page.total}`, 'data-round-claim': hearingClaimId, 'data-round-live': 'true' }) : null,
    ]),
    el('button', {
      class: 'round-page-button', type: 'button', text: '→',
      title: zh ? '下一轮' : 'Next round', 'aria-label': zh ? '下一轮' : 'Next round',
      'data-round-claim': hearingClaimId, 'data-round-target': nextRound?.round,
      disabled: nextRound ? undefined : '',
    }),
  ]);
  const roundModule = el('section', { class: 'round-module', 'aria-label': zh ? `第 ${page.index + 1} 轮对抗` : `Challenge round ${page.index + 1}` }, [
    roundHeader,
    el('div', { class: 'round-module-body' }, [challenge, selfGate, juryGrid]),
    pagination,
  ]);
  replace(panel, [el('div', { class: 'round-flow' }, [claimBlock, roundModule, admission])]);
}

export function renderIndictments(state) {
  const panel = byId('indictment-room');
  const zh = state.language === 'zh';
  const admitted = Object.values(state.indictments).filter((item) => selected(state, item.claimId)).sort((a, b) => (b.riskImpactScore || 0) - (a.riskImpactScore || 0));
  const rejected = state.rejections.filter((item) => selected(state, item.claimId));
  if (!admitted.length && !rejected.length) {
    replace(panel, [emptyState(zh ? '暂无争议事项。高质量质疑通过双陪审后将在此留痕。' : 'No disputed matters yet. Challenges admitted by both jurors will be recorded here.')]);
    return;
  }

  const admittedDetails = el('details', { open: true }, [
    el('summary', { text: `${zh ? '已准入争议事项' : 'Admitted disputed matters'} (${admitted.length})` }),
    el('div', { class: 'dispute-list' }, admitted.map((entry) => el('article', { class: 'card indictment' }, [
      el('div', { class: 'hearing-label' }, [el('h3', { text: entry.id || (zh ? '争议事项' : 'Disputed matter') }), badge(zh ? '已采纳' : 'Admitted', 'warning')]),
      el('p', { text: entry.challengeText || '--' }),
      el('div', { class: 'score-grid' }, [
        metric(zh ? '质疑成立度' : 'Challenge validity', entry.challengeValidityScore ?? (zh ? '评估中' : 'Assessing')),
        metric(zh ? '质疑严重度' : 'Severity', entry.challengeSeverityScore ?? entry.severity?.avgScore ?? (zh ? '待评估' : 'Pending')),
        metric(zh ? '风险影响' : 'Risk impact', entry.riskImpactScore ?? (zh ? '待计算' : 'Pending')),
      ]),
      el('p', { class: 'meta', text: `${zh ? '发起' : 'Challenger'}: ${entry.challengerModel || '--'} · ${zh ? '陪审原始分' : 'Jury scores'}: ${(entry.jurorScores || []).join(' / ') || '--'} · ${zh ? '强支持应答' : 'Strong-support response'}: ${entry.falsificationStatus || 'unaddressed'} · ${zh ? '覆盖率' : 'Coverage'}: ${entry.supportCoverage?.coverageRatio ?? 1} · ${zh ? '严重性倍率' : 'Severity multiplier'}: ${entry.supportObligationAdjustment?.severityMultiplier ?? 1}` }),
    ]))),
  ]);

  const rejectDetails = el('details', {}, [
    el('summary', { text: `${zh ? '驳回与过滤记录' : 'Rejected and filtered'} (${rejected.length})` }),
    el('div', { class: 'dispute-list' }, rejected.map((item) => el('article', { class: 'card rejection' }, [
      el('div', { class: 'hearing-label' }, [el('strong', { text: outcomeLabel(item.rejectionType, state.language) }), badge(zh ? '未准入' : 'Not admitted', 'neutral')]),
      el('p', { text: item.challengeText || '--' }),
      el('p', { class: 'meta', text: item.reason || '--' }),
    ]))),
  ]);
  replace(panel, [admittedDetails, rejectDetails]);
}

export function renderEvidence(state) {
  const container = byId('evidence-room');
  const relation = byId('evidence-relation').value;
  const query = byId('evidence-search').value.trim().toLowerCase();
  const items = Object.values(state.evidences)
    .filter((item) => selected(state, item.claimId))
    .filter((item) => relation === 'all' || normalizeRelation(item.relation) === relation)
    .filter((item) => !query || `${item.title || ''} ${item.domain || ''} ${item.url || ''}`.toLowerCase().includes(query));
  if (!items.length) {
    const isSearching = ['query_plan', 'evidence_room', 'follow_up_search'].includes(state.task.currentStage);
    replace(container, [emptyState(isSearching ? t(state.language, 'evidenceWaiting') : t(state.language, 'evidenceEmpty'))]);
    return;
  }

  const zh = state.language === 'zh';
  const reportRooms = (state.report?.claims || []).filter((claimReport) => selected(state, claimReport.claim?.id)).map((claimReport) => claimReport.evidenceRoom || {});
  const roomSummary = reportRooms.length ? el('p', { class: 'evidence-room-summary', text: `${zh ? '支持' : 'Supporting'} ${reportRooms.reduce((sum, room) => sum + (room.supportingEvidence || []).length, 0)} · ${zh ? '反对' : 'Refuting'} ${reportRooms.reduce((sum, room) => sum + (room.refutingEvidence || []).length, 0)} · ${zh ? '筛选驳回' : 'Screening rejected'} ${reportRooms.reduce((sum, room) => sum + (room.rejectedEvidenceCount || 0), 0)} · ${zh ? '强支持义务' : 'Strong-support obligations'} ${reportRooms.reduce((sum, room) => sum + (room.strongSupportObligations || []).length, 0)}` }) : null;
  const cards = items.map((item, index) => {
    const relationName = normalizeRelation(item.relation);
    const evidenceId = item.id || `EV-${String(index + 1).padStart(3, '0')}`;
    const excerpt = shortText(item.snippet || item.summary || evidenceRelationshipSummary(item, state.language), 88);
    return el('article', { class: `card evidence-card ${relationName}` }, [
      el('div', { class: 'evidence-card-top' }, [
        el('span', { class: 'evidence-id', text: evidenceId }),
        badge(t(state.language, relationName), relationName === 'refutes' ? 'danger' : relationName === 'supports' ? 'success' : relationName === 'context' ? 'info' : 'neutral'),
      ]),
      el('h3', { class: 'evidence-title', text: item.title || item.domain || (zh ? '未命名来源' : 'Untitled source') }),
      el('p', { class: 'meta evidence-source', text: `${item.domain || '--'} · ${item.sourceTier || item.sourceType || (zh ? '来源等级未知' : 'Unknown source tier')} · ${item.trustTier === 'high_trust' ? (zh ? '极高可信' : 'High trust') : (zh ? '开放网络' : 'Open web')}${item.sourceWeight === 1 ? ' · weight 1' : ''}` }),
      el('p', { class: 'evidence-summary', text: excerpt }),
      el('div', { class: 'evidence-scores' }, [
        el('span', { text: `${zh ? '质量' : 'Quality'} ${item.qualityScore ?? '--'}` }),
        el('span', { text: `${zh ? '相关性' : 'Relevance'} ${item.relevanceScore ?? '--'}` }),
      ]),
      el('div', { class: 'evidence-card-footer' }, [
        el('span', { class: 'meta mono', text: item.contentHash ? shortHash(item.contentHash) : evidenceId }),
        safeLink(item.url, t(state.language, 'openSource'), 'source-link'),
      ]),
    ]);
  });
  replace(container, [roomSummary, ...cards]);
}

export function renderActivities(state) {
  const container = byId('activity-log');
  const items = state.activities.filter((item) => state.activeClaimId === 'all' || !item.claimId || item.claimId === state.activeClaimId).slice(-300);
  if (!items.length) {
    replace(container, [emptyState(state.language === 'zh' ? '案件事件将在任务开始后记录。' : 'Case events will be recorded after the task starts.')]);
    return;
  }
  replace(container, items.map((event) => {
    const kind = /failed|timeout/.test(event.type) ? 'danger' : /warning|admitted/.test(event.type) ? 'warning' : /started|proposed|verdict/.test(event.type) ? 'info' : 'neutral';
    return el('div', { class: 'activity' }, [
      el('time', { text: formatTime(event.timestamp), datetime: event.timestamp || '' }),
      el('div', { class: 'activity-body' }, [
        badge(EVENT_LABELS[state.language]?.[event.type] || event.type, kind),
        el('p', { text: activityText(event, state.language) || (event.claimId ? event.claimId : stageLabel(state, event.stage)) || '' }),
      ]),
    ]);
  }));
  container.scrollTop = container.scrollHeight;
}

export function renderInferenceSteps(state) {
  const section = byId('inference-section');
  const container = byId('inference-steps');
  const steps = Object.values(state.inferenceSteps || {}).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  section.hidden = !steps.length;
  if (!steps.length) return;
  const zh = state.language === 'zh';
  replace(container, steps.map((step) => {
    const failed = step.status === 'failed' || step.status === 'timeout';
    const pending = step.status === 'started' || step.status === 'running';
    const requestId = step.requestId || (zh ? '凭证缺失' : 'Credential missing');
    return el('article', { class: `inference-step ${failed ? 'failed' : pending ? 'pending' : ''}` }, [
      el('div', { class: 'inference-row' }, [
        el('div', {}, [el('strong', { text: step.stageLabel || STAGES[state.language]?.[step.stage] || step.stage || 'AI' }), el('p', { class: 'meta', text: `${step.role || '--'}${step.claimId ? ` · ${step.claimId}` : ''}` })]),
        el('div', {}, [el('strong', { text: step.model || '--' }), el('p', { class: 'meta', text: step.createdAt ? new Date(step.createdAt).toLocaleString() : '--' })]),
        el('span', { class: `credential ${step.requestId ? '' : 'error'}`, text: `Request ID: ${requestId}` }),
        badge(step.status || '--', failed ? 'danger' : pending ? 'warning' : 'success'),
      ]),
      el('p', { class: 'meta', text: `${step.durationMs ?? step.latencyMs ?? '--'} ms${step.parentStepId ? ` · parent=${step.parentStepId}` : ''}${step.shardId ? ` · shard=${step.shardId}` : ''}` }),
    ]);
  }));
}

export function renderFinal(state) {
  const panel = byId('final-result');
  const result = state.finalResult;
  panel.hidden = !result;
  if (!result) return;
  byId('task-summary').insertAdjacentElement('afterend', panel);

  const report = state.report;
  const zh = state.language === 'zh';
  const score = result.truthScore;
  const confidence = normalizeConfidence(result.verificationConfidence);
  const primaryReason = textValue(report?.summary) || textValue(result.summary) || (result.modelVerdicts || []).map((item) => item.summaryReasonClaim).find(Boolean) || (zh ? '最终报告正在生成评分理由。' : 'The final report is generating the score reason.');
  const reliability = state.reliabilityStatus?.level || state.reliabilityStatus?.status || '--';
  const compliance = report?.compliance?.status || state.compliance?.status || '--';
  const scoreTone = scoreToneClass(score);

  const header = el('div', { class: 'verdict-header' }, [
    el('div', {}, [
      el('p', { class: 'section-index', text: 'FINAL VERDICT · 最终判决' }),
      el('h2', { class: 'verdict-title', text: zh ? '事实核验判决书' : 'Fact Verification Verdict' }),
      el('div', { class: 'verdict-score' }, [el('span', { class: `final-score ${scoreTone}`, text: score ?? '--' }), el('span', { class: 'score-denominator', text: '/ 100' })]),
      el('div', { class: `verdict-band ${scoreTone}`, text: displayVerdict(result.verdict, score, state.language) }),
      el('p', { class: 'verdict-summary', text: primaryReason }),
    ]),
    el('div', { class: 'verdict-status' }, [
      badge(report?.runMode || state.health?.runMode || '--', /mock|debug|partial/.test(report?.runMode || '') ? 'warning' : 'success'),
      badge(compliance, compliance === 'compliant' ? 'success' : 'warning'),
      el('span', { class: 'case-id', text: report?.id ? caseLabel(report.id) : caseLabel(state.task.id) }),
    ]),
  ]);

  const metrics = el('div', { class: 'verdict-metrics' }, [
    metric(zh ? '校验置信度' : 'Verification confidence', confidence),
    metric(zh ? '终审一致性' : 'Final agreement', result.agreementLevel || '--'),
    metric(zh ? '可靠性' : 'Reliability', reliability),
  ]);

  const reliabilityNotice = reliability !== '--' && !['full', 'reliable'].includes(String(reliability).toLowerCase()) ? el('div', { class: 'reliability-notice' }, [
    el('strong', { text: `${zh ? '可靠性披露' : 'Reliability disclosure'}: ${reliability}` }),
    ...(state.reliabilityStatus?.reasons || []).map((reason) => el('p', { text: reason })),
  ]) : null;

  const modelVerdicts = el('section', { class: 'verdict-section' }, [
    el('h3', { text: t(state.language, 'finalVerdicts') }),
    (result.modelVerdicts || []).length ? el('div', { class: 'card-grid' }, result.modelVerdicts.map((item, index) => el('article', { class: 'card final-model-card' }, [
      el('div', { class: 'hearing-label' }, [el('strong', { text: item.model || `${zh ? '终审模型' : 'Final model'} ${index + 1}` }), badge(item.role || (zh ? '终审' : 'Final'), 'running')]),
      el('p', { class: 'value', text: `${item.finalScore ?? '--'} / 100` }),
      el('p', { text: item.summaryReasonClaim || item.reason || (zh ? '无结构化理由' : 'No structured reason') }),
      el('p', { class: `meta credential ${item.requestId ? '' : 'error'}`, text: `Request ID: ${item.requestId || (zh ? '凭证缺失' : 'credential missing')}` }),
    ]))) : emptyState(zh ? '终审模型意见正在归集。' : 'Final model opinions are being collected.'),
  ]);

  const bodyChildren = [reliabilityNotice, modelVerdicts];
  if (report) {
    bodyChildren.push(
      el('section', { class: 'verdict-section' }, [
        el('div', { class: 'why-grid' }, [
          reasonColumn(t(state.language, 'whyHigher'), report.whyNotHigher, 'higher'),
          reasonColumn(t(state.language, 'whyLower'), report.whyNotLower, 'lower'),
        ]),
      ]),
      el('section', { class: 'verdict-section' }, [
        el('div', { class: 'section-heading' }, [el('h3', { text: t(state.language, 'auditReport') }), el('div', { class: 'links' }, [safeLink(`/reports/${report.id}`, 'JSON', 'source-link'), safeLink(`/reports/${report.id}?format=md`, 'Markdown', 'source-link'), safeLink(`/reports/${report.id}?format=html`, 'HTML', 'source-link')])]),
        el('dl', { class: 'audit-signature' }, [
          el('dt', { text: 'Report ID' }), el('dd', { text: report.id }),
          el('dt', { text: 'Report Hash' }), el('dd', { text: report.audit?.reportHash || '--' }),
          el('dt', { text: 'Evidence Index Hash' }), el('dd', { text: report.eventEvidenceIndex?.indexHash || '--' }),
          el('dt', { text: 'Dispute Room Hash' }), el('dd', { text: report.eventIndictmentRoom?.roomHash || '--' }),
          el('dt', { text: 'Anchor' }), el('dd', { text: anchorText(report.audit?.onChainAnchor, state.language) }),
        ]),
      ]),
    );
  } else {
    bodyChildren.push(el('p', { class: 'muted', text: zh ? '正在加载最终权威报告并校正实时状态…' : 'Loading and reconciling the authoritative final report…' }));
  }

  replace(panel, [header, metrics, el('div', { class: 'verdict-body' }, bodyChildren.filter(Boolean))]);
}

export function renderReports(reports) {
  const language = localStorage.getItem('gta-language') === 'en' ? 'en' : 'zh';
  const container = byId('report-list');
  const zh = language === 'zh';
  if (!reports.length) {
    replace(container, [emptyState(t(language, 'noReports'))]);
    return;
  }
  const rows = reports.map((item) => el('tr', {}, [
    tableCell(zh ? '案号' : 'Case', item.id, 'report-id'),
    tableCell(zh ? '输入摘要' : 'Input', item.inputSummary || (zh ? '无输入摘要' : 'No input summary'), 'report-summary'),
    tableCell('Truth Score', String(item.truthScore ?? '--'), 'numeric'),
    tableCell(zh ? '判决' : 'Verdict', item.overallVerdict || item.verdict || displayVerdict(null, item.truthScore, language)),
    tableCell(zh ? '运行模式' : 'Run mode', badge(item.runMode || '--', /mock|debug|partial/.test(item.runMode || '') ? 'warning' : 'success')),
    tableCell(zh ? '操作' : 'Action', safeLink(item.urls?.html || `/reports/${item.id}?format=html`, t(language, 'view'), 'source-link')),
  ]));
  const table = el('table', { class: 'report-table' }, [
    el('thead', {}, [el('tr', {}, [
      el('th', { text: zh ? '案号' : 'Case' }), el('th', { text: zh ? '输入摘要' : 'Input' }), el('th', { class: 'numeric', text: 'Truth Score' }),
      el('th', { text: zh ? '判决' : 'Verdict' }), el('th', { text: zh ? '运行模式' : 'Run mode' }), el('th', { text: zh ? '操作' : 'Action' }),
    ])]),
    el('tbody', {}, rows),
  ]);
  replace(container, [table]);
}

function selected(state, claimId) { return state.activeClaimId === 'all' || !claimId || claimId === state.activeClaimId; }
function stableParticipants(state) {
  const defaults = [
    { label: 'judge_a', model: 'moonshotai/Kimi-K2.6', realIdentity: true },
    { label: 'judge_b', model: 'MiniMaxAI/MiniMax-M2.7', realIdentity: true },
    { label: 'judge_c_simulated', model: 'moonshotai/Kimi-K2.6', realIdentity: false },
  ];
  const participants = (state.participants || state.v3Protocol?.participants || []).slice(0, 3);
  return defaults.map((fallback, index) => ({ ...fallback, ...(participants[index] || {}) }));
}
function seatKey(label) { const match = String(label || '').toLowerCase().match(/judge[_\s-]*([abc])/); return match ? `judge_${match[1]}` : String(label || '').toLowerCase(); }
function sameSeat(left, right) { return Boolean(left && right && seatKey(left) === seatKey(right)); }
function participantForLabel(state, label) { return stableParticipants(state).find((item) => sameSeat(item.label, label)); }
function displayModelName(value) { const name = String(value || '等待分配').split('/').at(-1); return name.replace(/^kimi-k2\.6$/i, 'Kimi-K2.6').replace(/^minimax-m2\.7$/i, 'MiniMax-M2.7'); }
function latestRound(state) { const rounds = Object.values(state.challengeRounds).filter((item) => selected(state, item.claimId)); return selectRoundPage(rounds).round; }
function latestModelActivity(state, label, type) { return [...state.activities].reverse().find((event) => event.type === type && sameSeat(event.model?.label, label)); }
function latestModelStep(state, participant, stage) { const model = participant.modelId || participant.model; return [...Object.values(state.inferenceSteps || {})].reverse().find((step) => step.stage === stage && (!model || step.model === model)); }
function currentHearingClaim(state, preferredId) { const claims = Object.values(state.claims); return claims.find((item) => item.id === (preferredId || state.activeClaimId)) || claims[0]; }
function countStatus(items, status) { return Object.values(items).filter((item) => item.status === status).length; }
function metric(label, value) { return el('div', { class: 'metric' }, [el('span', { class: 'muted', text: label }), el('strong', { text: String(value ?? '--') })]); }
function docketStat(label, value, className = '') { return el('div', { class: `docket-stat ${className}` }, [el('span', { class: 'muted', text: label }), el('strong', { text: String(value ?? '--') })]); }
function modelMeta(label, value, mono = false) { return el('p', {}, [el('span', { text: label }), el('strong', { class: mono ? 'credential' : '', text: value ?? '--' })]); }
function badge(text, kind = 'neutral') { return el('span', { class: `badge ${kind}`, text: String(text) }); }
function emptyState(text) { return el('div', { class: 'empty-state', text }); }
function normalizeConfidence(value) { const n = Number(value); return Number.isFinite(n) ? `${Math.round(n <= 1 ? n * 100 : n)}%` : '--'; }
function normalizeRelation(value) { const relation = String(value || 'unknown').toLowerCase(); if (relation.includes('support')) return 'supports'; if (relation.includes('refut') || relation.includes('contradict')) return 'refutes'; if (relation.includes('context')) return 'context'; return 'unknown'; }
function connectionLabel(value, language = 'zh') { const map = language === 'en' ? { idle: 'Disconnected', connecting: 'Connecting', connected: 'Connected', reconnecting: 'Reconnecting', closed: 'Closed' } : { idle: '未连接', connecting: '连接中', connected: '已连接', reconnecting: '恢复中', closed: '已关闭' }; return map[value] || value; }
function outcomeLabel(value, language = 'zh') { const map = language === 'en' ? { admitted: 'Admitted as disputed matter', self_vetoed: 'Challenger self-vetoed', challenger_gave_up: 'No distinct challenge; abandoned', gave_up: 'Challenge abandoned', jury_rejected: 'Rejected by jury', duplicate_rejected: 'Duplicate challenge', waiting_jury: 'Waiting for jury', jury_review: 'Jury reviewing' } : { admitted: '已采纳为争议事项', self_vetoed: '质疑者自我否决', challenger_gave_up: '无独立新质疑，主动放弃', gave_up: '放弃质疑', jury_rejected: '陪审驳回', duplicate_rejected: '重复质疑', waiting_jury: '等待陪审', jury_review: '陪审中' }; return map[value] || value || (language === 'en' ? 'Processing' : '处理中'); }
function roundPhaseLabel(value, language = 'zh') { const map = language === 'en' ? { challenge: 'Generating challenge', self_review: 'Self-review complete', jury_waiting: 'Waiting for dual defense', jury_partial: 'One defense submitted', decision: 'Preparing decision', complete: 'Round completed' } : { challenge: '生成质疑中', self_review: '自评完成', jury_waiting: '等待双辩护', jury_partial: '一份辩护已提交', decision: '生成本轮裁决', complete: '本轮已完成' }; return map[value] || map.challenge; }
function stageLabel(state, stage) { return STAGES[state.language]?.[stage] || stage; }
function currentStageGroup(stage) { return STAGE_GROUPS.find((group) => group.stages.includes(stage))?.id || 'intake'; }
function activityText(event, language = 'zh') { const payload = event.payload || {}; return payload.challengeText || payload.reasonClaim || payload.query || payload.evidence?.title || payload.error?.message || payload.message || STAGES[language]?.[event.stage] || event.claimId || ''; }
function evidenceRelationshipSummary(item, language = 'zh') { const relation = normalizeRelation(item.relation); const map = language === 'en' ? { supports: 'This evidence supports a factual element of the claim.', refutes: 'This evidence contradicts a factual element of the claim.', context: 'This evidence provides context without directly proving or refuting the claim.', unknown: 'The relationship between this evidence and the claim remains uncertain.' } : { supports: '该证据支持待核验 Claim 中的相关事实。', refutes: '该证据与待核验 Claim 中的相关事实相矛盾。', context: '该证据提供相关背景，但不能直接证明或反驳 Claim。', unknown: '该证据与待核验 Claim 的关系尚不明确。' }; return map[relation]; }
function taskStatusLabel(value, language = 'zh') { const map = language === 'en' ? { idle: 'Idle', queued: 'Queued', running: 'Running', completed: 'Completed', failed: 'Failed', interrupted: 'Interrupted', waiting_jury: 'Waiting for jury', jury_review: 'Jury review' } : { idle: '待受理', queued: '排队中', running: '核验中', completed: '已完成', failed: '失败', interrupted: '已中断', waiting_jury: '等待陪审', jury_review: '陪审中' }; return map[value] || value || '--'; }
function claimStatusLabel(value, language = 'zh') { const map = language === 'en' ? { extracted: 'Extracted', started: 'Running', completed: 'Completed', failed: 'Failed', converged: 'Converged', hard_cap_reached: 'Hard cap' } : { extracted: '已提取', started: '核验中', completed: '已完成', failed: '失败', converged: '已收敛', hard_cap_reached: '达到上限' }; return map[value] || (language === 'zh' ? '等待' : 'Waiting'); }
function modelStatusLabel(value, language = 'zh') { const map = language === 'en' ? { waiting: 'Waiting', running: 'Running', completed: 'Completed', failed: 'Failed', timeout: 'Timeout' } : { waiting: '等待', running: '运行中', completed: '已完成', failed: '失败', timeout: '超时' }; return map[value] || value || (language === 'zh' ? '等待' : 'Waiting'); }
function roleLabel(value, language = 'zh') { const map = language === 'en' ? { challenger: 'Challenger', juror: 'Juror', rebutter: 'Rebutter', verifier: 'Verifier', severity_assessor: 'Severity', final_aggregator: 'Final aggregator' } : { challenger: '质疑者', juror: '陪审员', rebutter: '辩护者', verifier: '核验者', severity_assessor: '严重性评估', final_aggregator: '终审聚合' }; return map[value] || value; }
function displayVerdict(verdict, score, language = 'zh') { if (verdict && !/^(supported|mostly_correct|partially_correct|uncertain|likely_refuted|refuted)$/i.test(String(verdict))) return String(verdict); const n = Number(score); const bands = language === 'en' ? [[85, 'Supported'], [75, 'Mostly correct with qualifications'], [60, 'Partially correct or incomplete'], [45, 'Mixed or insufficient evidence'], [25, 'Likely refuted'], [0, 'Refuted']] : [[85, '基本可信'], [75, '大体正确但有限定'], [60, '部分正确或表达不完整'], [45, '证据混合或不足'], [25, '大概率不实'], [0, '基本不可信']]; return bands.find(([minimum]) => n >= minimum)?.[1] || (language === 'zh' ? '待评估' : 'Pending'); }
function scoreToneClass(score) { const n = Number(score); if (n >= 85) return 'score-supported'; if (n >= 75) return 'score-mostly'; if (n >= 60) return 'score-partial'; if (n >= 45) return 'score-uncertain'; if (n >= 25) return 'score-likely-refuted'; return 'score-refuted'; }
function statusDot(status) { return status === 'completed' || status === 'converged' ? '✓' : status === 'failed' ? '!' : status === 'started' ? '●' : '○'; }
function caseLabel(value) { const raw = String(value || '').replace(/^report:/, ''); return `CASE ${raw.length > 22 ? `${raw.slice(0, 19)}…` : raw}`; }
function elapsedTime(value) { if (!value) return '--'; const start = new Date(value).getTime(); if (!Number.isFinite(start)) return '--'; const seconds = Math.max(0, Math.floor((Date.now() - start) / 1000)); const minutes = Math.floor(seconds / 60); return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`; }
function shortHash(value) { const text = String(value || ''); return text.length > 20 ? `${text.slice(0, 10)}…${text.slice(-8)}` : text; }
function shortText(value, limit) { const text = String(value || '').replace(/\s+/g, ' ').trim(); return text.length > limit ? `${text.slice(0, limit).trim()}…` : text; }
function formatTime(value) { try { return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }); } catch { return '--'; } }
function textValue(value) { if (typeof value === 'string') return value; if (Array.isArray(value)) return value.filter(Boolean).join(' '); if (value && typeof value === 'object') return value.text || value.summary || value.reason || ''; return ''; }
function anchorText(anchor, language = 'zh') { if (!anchor) return language === 'zh' ? '未配置' : 'Not configured'; if (typeof anchor === 'string') return anchor; return anchor.status || anchor.type || anchor.transactionHash || JSON.stringify(anchor); }
function uniqueModels(models) { const seen = new Set(); return models.filter((model) => { const key = model.label || `${model.modelId || model.model}:${model.role || ''}`; if (seen.has(key)) return false; seen.add(key); return true; }); }
function reasonColumn(title, items = [], className = '') { const values = (items || []).map((item) => textValue(item) || String(item)).filter(Boolean).slice(0, 8); return el('div', { class: `reason-column ${className}` }, [el('h3', { text: title }), values.length ? el('ul', { class: 'reason-list' }, values.map((item) => el('li', { text: item }))) : el('p', { class: 'muted', text: '--' })]); }
function tableCell(label, content, className = '') { const node = el('td', { class: className, 'data-label': label }); if (content instanceof Node) node.append(content); else node.textContent = String(content ?? '--'); return node; }
function safeLink(url, label, className = '') { const anchor = el('a', { class: className, text: label, 'aria-label': `${label} (${url || ''})` }); try { if (!url) throw new Error(); const parsed = new URL(url, location.origin); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(); anchor.href = parsed.href; anchor.target = '_blank'; anchor.rel = 'noopener noreferrer'; } catch { anchor.removeAttribute('href'); } return anchor; }
function replace(node, children) { node.replaceChildren(...children.filter(Boolean)); }
function byId(id) { return document.getElementById(id); }
function el(tag, attrs = {}, children = []) { const node = document.createElement(tag); for (const [key, value] of Object.entries(attrs)) { if (value === undefined || value === null) continue; if (key === 'text') node.textContent = String(value); else if (key === 'class') node.className = value; else if (key === 'open') node.open = Boolean(value); else node.setAttribute(key, String(value)); } const list = Array.isArray(children) ? children : [children]; node.append(...list.filter(Boolean)); return node; }
