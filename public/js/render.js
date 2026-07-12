import { t } from './language.js';

const STAGES = {
  zh:{normalize_input:'整理输入',extract_claims:'提取事实声明',claim_total:'处理 Claim',query_plan:'规划证据检索',evidence_room:'建立证据室',verifier_and_challenge:'独立验证与初步质疑',rebuttals:'证据辩护',follow_up_search:'补充证据检索',v3_challenge_jury:'质疑与双陪审',severity:'罪证严重性评估',final_aggregation:'三模型终审',anchor:'审计锚定',report_write:'生成报告'},
  en:{normalize_input:'Normalize input',extract_claims:'Extract claims',claim_total:'Process claim',query_plan:'Plan retrieval',evidence_room:'Build evidence room',verifier_and_challenge:'Independent verification',rebuttals:'Evidence rebuttal',follow_up_search:'Follow-up search',v3_challenge_jury:'Challenge and jury',severity:'Severity assessment',final_aggregation:'Final aggregation',anchor:'Audit anchor',report_write:'Write report'},
};
const EVENT_LABELS = {
  zh:{'task.created':'任务已创建','task.started':'任务开始','task.completed':'任务完成','task.failed':'任务失败','stage.started':'阶段开始','stage.completed':'阶段完成','claim.extracted':'提取 Claim','claim.started':'开始处理 Claim','claim.completed':'Claim 完成','search.started':'开始检索','search.completed':'检索完成','search.failed':'检索失败','evidence.added':'新增证据','model.role_assigned':'模型角色变化','model.call_started':'模型调用开始','model.call_completed':'模型调用完成','challenge.proposed':'提出质疑','challenge.self_vetoed':'质疑者自我否决','jury.verdict':'陪审意见','challenge.admitted':'质疑进入罪证室','challenge.jury_rejected':'陪审驳回','challenge.duplicate_rejected':'重复质疑','severity.model_scored':'严重性评分','final_aggregation.model_scored':'终审模型评分','truth_score.ready':'Truth Score 就绪','report.ready':'报告已生成'},
  en:{'task.created':'Task created','task.started':'Task started','task.completed':'Task completed','task.failed':'Task failed','stage.started':'Stage started','stage.completed':'Stage completed','claim.extracted':'Claim extracted','claim.started':'Claim started','claim.completed':'Claim completed','search.started':'Search started','search.completed':'Search completed','search.failed':'Search failed','evidence.added':'Evidence added','model.role_assigned':'Model role changed','model.call_started':'Model call started','model.call_completed':'Model call completed','challenge.proposed':'Challenge proposed','challenge.self_vetoed':'Challenge self-vetoed','jury.verdict':'Jury verdict','challenge.admitted':'Challenge admitted','challenge.jury_rejected':'Jury rejected','challenge.duplicate_rejected':'Duplicate rejected','severity.model_scored':'Severity scored','final_aggregation.model_scored':'Final score returned','truth_score.ready':'Truth Score ready','report.ready':'Report ready'},
};

export function renderAll(state) {
  const toggle=byId('language-toggle'); const running=Boolean(state.task.id&&['queued','running'].includes(state.task.status));
  toggle.disabled=running; toggle.title=running?(state.language==='zh'?'任务运行时锁定输出语言':'Output language is locked while a task is running'):'';
  renderHealth(state); renderWarnings(state); renderSummary(state); renderClaims(state); renderModels(state);
  renderChallenge(state); renderIndictments(state); renderEvidence(state); renderActivities(state); renderInferenceSteps(state); renderFinal(state);
}

export function renderHealth(state) {
  const health = byId('health-status'); const mode = byId('run-mode');
  health.textContent = state.health ? t(state.language,'online') : state.error?.health ? t(state.language,'offline') : t(state.language,'checking');
  health.className = `badge ${state.health ? 'success' : state.error?.health ? 'danger' : 'neutral'}`;
  const reportMode=state.report?.runMode; const compliance=state.report?.compliance?.status;
  mode.textContent = reportMode==='gonka_live'&&compliance==='compliant' ? 'Gonka Live' : reportMode==='gonka_partial' ? 'Gonka Partial' : state.health?.runtimeProfile==='competition'&&state.health?.competitionReady ? 'Competition Ready' : state.health?.runMode || '--';
  mode.className = `badge ${/mock|debug|partial|routing|not ready/i.test(mode.textContent) || state.health?.competitionReady===false&&state.health?.runtimeProfile==='competition' ? 'warning' : 'success'}`;
}

export function renderWarnings(state) {
  const panel = byId('warning-panel');
  const reasons = [
    ...(state.reliabilityStatus?.reasons || []),
    ...(state.degradationStatus?.v3ProtocolDegradations || []).map((item) => `${state.language==='zh'?'协议降级':'Protocol degradation'}：${item}`),
    ...(state.warnings || []).map((item) => item.message || item.reason || String(item)),
  ].filter(Boolean);
  panel.hidden = reasons.length === 0;
  replace(panel, reasons.slice(-8).map((reason) => el('p', { text: reason })));
}

export function renderSummary(state) {
  const panel = byId('task-summary');
  const running = Boolean(state.task.id);
  panel.hidden = !running; byId('workspace').hidden = !running; byId('evidence-section').hidden = !running;
  if (!running) return;
  const p = state.task.progress || {};
  const zh=state.language==='zh';
  replace(panel, [el('div',{class:'summary-grid'},[
    metric(zh?'任务':'Task', state.task.id), metric(zh?'状态':'Status', state.task.status), metric(zh?'阶段':'Stage', stageLabel(state,state.task.currentStage) || (zh?'排队中':'Queued')),
    metric('Claim', `${p.claimsCompleted || countStatus(state.claims,'completed')} / ${p.claimsTotal || Object.keys(state.claims).length}`),
    metric(zh?'证据':'Evidence', p.evidenceCount ?? Object.keys(state.evidences).length), metric(zh?'罪证':'Indictments', p.indictmentCount ?? Object.keys(state.indictments).length),
    metric(zh?'驳回':'Rejected', p.rejectionCount ?? state.rejections.length), metric(zh?'模型调用':'Model calls', p.modelCallCount || 0), metric(zh?'实时连接':'Connection', state.connectionStatus),
  ])]);
  byId('connection-status').textContent = connectionLabel(state.connectionStatus,state.language);
  byId('connection-status').className = `badge ${state.connectionStatus === 'connected' ? 'success' : state.connectionStatus === 'reconnecting' ? 'warning' : 'neutral'}`;
}

export function renderClaims(state) {
  const nav = byId('claim-tabs'); const claims = Object.values(state.claims);
  nav.hidden = claims.length === 0;
  const all = el('button',{text:`${state.language==='zh'?'全部':'All'} (${claims.length})`,class:state.activeClaimId==='all'?'active':''}); all.dataset.claimId='all';
  replace(nav,[all,...claims.map((claim,index)=>{ const b=el('button',{text:`Claim ${index+1} · ${short(claim.text,34)} · ${claim.status || (state.language==='zh'?'等待':'waiting')}`,class:state.activeClaimId===claim.id?'active':''}); b.dataset.claimId=claim.id; return b; })]);
}

export function renderModels(state) {
  const container=byId('model-seats'); const zh=state.language==='zh';
  const allModels=Object.values(state.models);
  let models=allModels.filter(model=>/^judge_/.test(model.label||'')||['challenger','juror','severity_assessor','final_aggregator'].includes(model.role));
  if (!models.length) models=allModels.filter(model=>/^verifier_[abc]$/.test(model.label||''));
  if (!models.length) models=[{label:'Model A'},{label:'Model B'},{label:'Model C'}];
  while(models.length<3) models.push({label:`Model ${String.fromCharCode(65+models.length)}`,realIdentity:false});
  replace(container,models.slice(0,3).map(model=>el('article',{class:`card model-card ${model.status==='failed'?'failed':model.role==='juror'?'juror':model.status==='running'?'active':''}`},[
    el('h3',{text:model.label||model.modelId||(zh?'等待分配':'Unassigned')}), badge(model.role||(zh?'等待中':'waiting'),model.realIdentity===false?'warning':'info'),
    textLine(zh?'模型':'Model',model.modelId||model.model||'--'), textLine(zh?'状态':'Status',model.status||'waiting'), textLine('Claim',model.claimId||'--'),
    textLine(zh?'最近分数':'Latest score',model.score??model.finalScore??model.modelScore??'--'), textLine('Request ID',model.requestId||(zh?'不可用':'unavailable')),
    model.realIdentity===false?el('p',{class:'error',text:zh?'模拟身份 / 非独立模型':'Simulated identity / not an independent model'}):null,
  ].filter(Boolean))));
}

export function renderChallenge(state) {
  const panel=byId('challenge-panel'); const zh=state.language==='zh'; const rounds=Object.values(state.challengeRounds).filter(item=>selected(state,item.claimId));
  const round=rounds.sort((a,b)=>(b.round||0)-(a.round||0))[0];
  if(!round){replace(panel,[el('p',{class:'muted',text:zh?'等待质疑轮次开始…':'Waiting for challenge round…'})]);return;}
  replace(panel,[el('div',{class:'round-flow'},[
    el('article',{class:'card'},[el('h3',{text:zh?'质疑者':'Challenger'}),textLine(zh?'模型':'Model',round.challenger?.label||round.challengerModel||'--'),el('p',{text:round.challengeText||(zh?'生成中…':'Generating…')}),scoreLine(zh?'自评分':'Self score',round.challengerSelfScore,zh)]),
    el('article',{class:'card'},[el('h3',{text:zh?'双陪审/辩护':'Dual jury / defense'}),...(round.jurors||[]).map((jury,index)=>el('div',{},[el('strong',{text:`Juror ${index+1} · ${jury.model?.label||'--'}`}),el('p',{text:`${jury.confidenceScore??'--'} ${zh?'分':'points'} · ${jury.isDuplicate?(zh?'判定重复':'duplicate'):(zh?'非重复':'not duplicate')} · ${jury.reasonClaim||(zh?'等待理由':'waiting for reason')}`} )]))]),
    el('article',{class:'card'},[el('h3',{text:zh?'准入裁决':'Admission decision'}),badge(outcomeLabel(round.outcome||round.status,state.language),round.outcome==='admitted'?'danger':'neutral'),el('p',{class:'muted',text:`${zh?'轮次':'Round'} ${round.round??0}`})]),
  ])]);
}

export function renderIndictments(state) {
  const panel=byId('indictment-room'); const zh=state.language==='zh'; const admitted=Object.values(state.indictments).filter(item=>selected(state,item.claimId)).sort((a,b)=>(b.riskImpactScore||0)-(a.riskImpactScore||0));
  const rejected=state.rejections.filter(item=>selected(state,item.claimId));
  const admittedDetails=el('details',{open:true},[el('summary',{text:`${zh?'已准入':'Admitted'} (${admitted.length})`}),...admitted.map(entry=>el('article',{class:'card indictment'},[
    el('h3',{text:entry.id||(zh?'罪证':'Indictment')}),el('p',{text:entry.challengeText||'--'}),
    el('div',{class:'score-grid'},[metric(zh?'质疑分':'Challenge score',entry.challengeValidityScore??(zh?'评估中':'assessing')),metric(zh?'严重分':'Severity',entry.challengeSeverityScore??entry.severity?.avgScore??(zh?'待量刑':'pending')),metric(zh?'风险影响':'Risk impact',entry.riskImpactScore??(zh?'待计算':'pending'))]),
    el('p',{class:'meta',text:`${zh?'发起':'Challenger'}: ${entry.challengerModel||'--'} · ${zh?'陪审':'Jury'}: ${(entry.jurorScores||[]).join(' / ')||'--'} · ${zh?'严重分原值':'Raw severity'}: ${(entry.severity?.scores||entry.severityScores||[]).join(' / ')||'--'} · ${zh?'分歧':'Disagreement'}: ${entry.severity?.disagreement||'--'}`}),
  ]))]);
  const rejectDetails=el('details',{},[el('summary',{text:`${zh?'驳回记录':'Rejected'} (${rejected.length})`}),...rejected.map(item=>el('article',{class:'card rejection'},[el('strong',{text:outcomeLabel(item.rejectionType,state.language)}),el('p',{text:item.challengeText||'--'}),el('p',{class:'meta',text:item.reason||'--'})]))]);
  replace(panel,[admittedDetails,rejectDetails]);
}

export function renderEvidence(state) {
  const container=byId('evidence-room'); const relation=byId('evidence-relation').value; const query=byId('evidence-search').value.trim().toLowerCase();
  const items=Object.values(state.evidences).filter(item=>selected(state,item.claimId)).filter(item=>relation==='all'||normalizeRelation(item.relation)===relation).filter(item=>!query||`${item.title} ${item.domain}`.toLowerCase().includes(query));
  if(!items.length){replace(container,[el('p',{class:'muted',text:state.task.currentStage==='evidence_room'?t(state.language,'evidenceWaiting'):t(state.language,'evidenceEmpty')})]);return;}
  replace(container,items.map(item=>{const relationName=normalizeRelation(item.relation);return el('article',{class:`card evidence evidence-mini ${relationName}`},[
    el('div',{},[el('div',{class:'section-heading'},[el('h3',{text:item.title||item.url||(state.language==='zh'?'未命名来源':'Untitled source')}),badge(t(state.language,relationName),relationName==='refutes'?'danger':relationName==='supports'?'success':'info')]),
      el('p',{class:'evidence-summary',text:evidenceRelationshipSummary(item,state.language)})]),
    el('div',{},[el('p',{class:'meta',text:`${item.domain||'--'} · ${state.language==='zh'?'质量':'quality'} ${item.qualityScore??'--'} · ${state.language==='zh'?'相关性':'relevance'} ${item.relevanceScore??'--'}`}),safeLink(item.url,t(state.language,'openSource'))]),
  ])}));
}

export function renderActivities(state) {
  const container=byId('activity-log'); const items=state.activities.filter(item=>state.activeClaimId==='all'||!item.claimId||item.claimId===state.activeClaimId).slice(-300);
  replace(container,items.map(event=>el('div',{class:'activity'},[el('time',{text:formatTime(event.timestamp)}),badge(EVENT_LABELS[state.language]?.[event.type]||event.type,event.type.includes('failed')?'danger':event.type.includes('admitted')?'warning':'neutral'),el('span',{text:` ${activityText(event,state.language)}`})])));
  container.scrollTop=container.scrollHeight;
}

export function renderInferenceSteps(state) {
  const section=byId('inference-section'); const container=byId('inference-steps'); const steps=Object.values(state.inferenceSteps||{}).sort((a,b)=>String(a.createdAt||'').localeCompare(String(b.createdAt||'')));
  section.hidden=!steps.length; if(!steps.length)return; const zh=state.language==='zh';
  replace(container,steps.map(step=>el('article',{class:`card inference-step ${step.status==='failed'||step.status==='timeout'?'failed':''}`},[
    el('div',{class:'section-heading'},[el('strong',{text:step.stageLabel||STAGES[state.language]?.[step.stage]||step.stage||'AI'}),badge(step.status||'--',step.status==='ok'?'success':step.status==='failed'||step.status==='timeout'?'danger':'neutral')]),
    el('p',{text:`${step.role||'--'} · ${step.model||'--'}${step.claimId?` · ${step.claimId}`:''}`}),
    el('p',{class:'meta',text:`Request ID: ${step.requestId||(zh?'Gonka Request ID 不可用':'Gonka Request ID unavailable')}`}),
    el('p',{class:'meta',text:`${step.createdAt?new Date(step.createdAt).toLocaleString():'--'} · ${step.durationMs??step.latencyMs??'--'} ms${step.parentStepId?` · parent=${step.parentStepId}`:''}`}),
  ])));
}

export function renderFinal(state) {
  const panel=byId('final-result'); const result=state.finalResult; panel.hidden=!result;
  if(!result)return;
  const report=state.report; const confidence=normalizeConfidence(result.verificationConfidence); const zh=state.language==='zh';
  const primaryReason=report?.summary||result.summary||(result.modelVerdicts||[]).map(item=>item.summaryReasonClaim).filter(Boolean)[0]||(zh?'最终报告正在生成评分理由。':'The final report is generating the score reason.');
  const warning=state.reliabilityStatus?.level&&state.reliabilityStatus.level!=='full'?el('div',{class:'warning-panel panel'},[el('strong',{text:`${zh?'可靠性':'Reliability'}：${state.reliabilityStatus.level}`}),...(state.reliabilityStatus.reasons||[]).map(reason=>el('p',{text:reason}))]):null;
  const hero=el('div',{class:'result-hero'},[el('div',{class:'result-layout'},[
    el('div',{},[el('p',{class:'muted',text:'Truth Score'}),el('div',{class:'final-score',text:String(result.truthScore??'--')}),badge(result.verdict||'--',verdictKind(result.truthScore))]),
    el('div',{},[el('h2',{text:t(state.language,'scoreReason')}),el('p',{class:'result-reason',text:primaryReason}),el('div',{class:'score-grid'},[metric(zh?'校验置信度':'Verification confidence',confidence),metric(zh?'终审一致性':'Final agreement',result.agreementLevel||'--'),metric(zh?'运行模式':'Run mode',report?.runMode||state.health?.runMode||'--')])]),
  ])]);
  replace(panel,[warning,hero,
    el('h3',{text:t(state.language,'finalVerdicts')}),el('div',{class:'card-grid'},(result.modelVerdicts||[]).map(item=>el('article',{class:'card'},[el('strong',{text:item.model||(zh?'模型':'Model')}),el('p',{class:'value',text:`${item.finalScore??'--'}${zh?' 分':' points'}`}),el('p',{text:item.summaryReasonClaim||item.reason||(zh?'无结构化理由':'No structured reason')}),el('p',{class:'meta',text:`Request ID: ${item.requestId||(zh?'不可用':'unavailable')}`})]))),
    report?el('div',{},[textList(t(state.language,'whyHigher'),report.whyNotHigher),textList(t(state.language,'whyLower'),report.whyNotLower),el('h3',{text:t(state.language,'auditReport')}),el('div',{class:'links'},[safeLink(`/reports/${report.id}`,'JSON'),safeLink(`/reports/${report.id}?format=md`,'Markdown'),safeLink(`/reports/${report.id}?format=html`,'HTML')]),el('pre',{text:`Report ID: ${report.id}\nReport Hash: ${report.audit?.reportHash||'--'}\nEvidence Room Hash: ${report.eventEvidenceIndex?.indexHash||'--'}\nIndictment Room Hash: ${report.eventIndictmentRoom?.roomHash||'--'}\nAnchor: ${JSON.stringify(report.audit?.onChainAnchor||{})}`})]):el('p',{class:'muted',text:zh?'正在加载最终权威报告并校正实时状态…':'Loading the authoritative final report…'}),
  ].filter(Boolean));
}

export function renderReports(reports) { const language=localStorage.getItem('gta-language')==='en'?'en':'zh';const container=byId('report-list'); if(!reports.length){replace(container,[el('p',{class:'muted',text:t(language,'noReports')})]);return;} replace(container,reports.map(item=>el('div',{class:'report-row'},[el('strong',{text:item.id}),el('span',{text:item.inputSummary||(language==='zh'?'无输入摘要':'No input summary')}),el('span',{text:String(item.truthScore??'--')}),badge(item.runMode||'--',/mock|debug|partial/.test(item.runMode||'')?'warning':'success'),safeLink(item.urls?.html||`/reports/${item.id}?format=html`,t(language,'view'))]))); }

function selected(state,claimId){return state.activeClaimId==='all'||!claimId||claimId===state.activeClaimId} function countStatus(items,status){return Object.values(items).filter(item=>item.status===status).length}
function metric(label,value){return el('div',{class:'metric'},[el('span',{class:'muted',text:label}),el('strong',{text:String(value??'--')})])} function textLine(label,value){return el('p',{class:'meta',text:`${label}: ${value??'--'}`})} function scoreLine(label,value,zh=true){return el('p',{text:`${label}: ${value??(zh?'评估中':'assessing')}`})}
function textList(title,items=[]){return el('div',{},[el('strong',{text:title}),el('ul',{},(items||[]).slice(0,8).map(item=>el('li',{text:String(item)})))])}
function badge(text,kind='neutral'){return el('span',{class:`badge ${kind}`,text:String(text)})} function short(value,n){const s=String(value||'');return s.length>n?`${s.slice(0,n)}…`:s} function clamp(value){return Math.max(0,Math.min(100,Number(value)||0))}
function normalizeConfidence(value){const n=Number(value);return Number.isFinite(n)?`${Math.round((n<=1?n*100:n))}%`:'--'} function normalizeRelation(value){const v=String(value||'unknown').toLowerCase();if(v.includes('support'))return'supports';if(v.includes('refut')||v.includes('contradict'))return'refutes';if(v.includes('context'))return'context';return'unknown'}
function connectionLabel(value,language='zh'){const map=language==='en'?{idle:'Disconnected',connecting:'Connecting',connected:'Connected',reconnecting:'Reconnecting',closed:'Closed'}:{idle:'未连接',connecting:'连接中',connected:'已连接',reconnecting:'恢复中',closed:'已关闭'};return map[value]||value}
function outcomeLabel(value,language='zh'){const map=language==='en'?{admitted:'Admitted',self_vetoed:'Self-vetoed',jury_rejected:'Jury rejected',duplicate_rejected:'Duplicate rejected',waiting_jury:'Waiting for jury',jury_review:'Jury review'}:{admitted:'已进入罪证室',self_vetoed:'质疑者自我否决',jury_rejected:'陪审驳回',duplicate_rejected:'重复质疑',waiting_jury:'等待陪审',jury_review:'陪审中'};return map[value]||value||(language==='en'?'Processing':'处理中')}
function stageLabel(state,stage){return STAGES[state.language]?.[stage]||stage}
function activityText(event,language='zh'){const p=event.payload||{};return p.challengeText||p.reasonClaim||p.query||p.evidence?.title||p.error?.message||p.message||STAGES[language]?.[event.stage]||event.claimId||''}
function evidenceRelationshipSummary(item,language='zh'){const relation=normalizeRelation(item.relation);const map=language==='en'?{supports:'This evidence supports a factual element of the text being verified.',refutes:'This evidence contradicts a factual element of the text being verified.',context:'This evidence provides relevant context but does not directly prove or disprove the text.',unknown:'The relationship between this evidence and the text remains uncertain.'}:{supports:'该证据支持待核验文本中的相关事实。',refutes:'该证据与待核验文本中的相关事实相矛盾。',context:'该证据提供相关背景，但不能直接证明或反驳待核验文本。',unknown:'该证据与待核验文本的关系尚不明确。'};return map[relation]}
function verdictKind(score){const n=Number(score);return n>=70?'success':n<45?'danger':'warning'}
function formatTime(value){try{return new Date(value).toLocaleTimeString()}catch{return'--'}}
function safeLink(url,label){const a=el('a',{text:label});try{const parsed=new URL(url,location.origin);if(!['http:','https:'].includes(parsed.protocol))throw new Error();a.href=parsed.href;a.target='_blank';a.rel='noopener noreferrer'}catch{a.removeAttribute('href');a.textContent=label}return a}
function replace(node,children){node.replaceChildren(...children.filter(Boolean))} function byId(id){return document.getElementById(id)}
function el(tag,attrs={},children=[]){const node=document.createElement(tag);for(const[key,value]of Object.entries(attrs)){if(value===undefined||value===null)continue;if(key==='text')node.textContent=String(value);else if(key==='class')node.className=value;else if(key==='open')node.open=Boolean(value);else if(key==='style')node.setAttribute('style',value);else node.setAttribute(key,String(value))}const list=Array.isArray(children)?children:[children];node.append(...list.filter(Boolean));return node}
