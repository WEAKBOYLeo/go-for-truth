import { api } from './api.js';
import { createInitialState } from './state.js';
import { hydrateSnapshot, reconcileReport, reduceEvent } from './reducer.js';
import { renderAll, renderElapsed, renderReports, renderWarnings } from './render.js';
import { applyStaticLanguage, t } from './language.js';

const state = createInitialState();
let eventSource = null;
let reconnectTimer = null;
let elapsedTimer = null;
const textArea = document.getElementById('verification-text');
const urlInput = document.getElementById('verification-url');
const verifyButton = document.getElementById('verify-button');
const clearButton = document.getElementById('clear-button');
const newButton = document.getElementById('new-button');
const formError = document.getElementById('form-error');

boot();

async function boot() {
  applyStaticLanguage(state.language);
  bindEvents();
  elapsedTimer=setInterval(()=>renderElapsed(state),1000);
  await Promise.allSettled([loadHealth(), loadReports()]);
  const params = new URLSearchParams(location.search);
  const taskId = params.get('task'); const reportId = params.get('report');
  if (taskId) await restoreTask(taskId);
  else if (reportId) await loadReportById(reportId);
  renderAll(state);
}

function bindEvents() {
  textArea.addEventListener('input', () => { document.getElementById('char-count').textContent = `${textArea.value.length} / 10000`; updateSubmit(); });
  urlInput.addEventListener('input', updateSubmit);
  for (const button of document.querySelectorAll('[data-input-type]')) button.addEventListener('click', () => setInputType(button.dataset.inputType));
  for (const input of document.querySelectorAll('[name="challenge-intensity"]')) input.addEventListener('change', () => { if (input.checked) state.budgetMode=input.value; });
  verifyButton.addEventListener('click', createTask);
  clearButton.addEventListener('click', () => { textArea.value=''; urlInput.value=''; textArea.dispatchEvent(new Event('input')); formError.textContent=''; });
  newButton.addEventListener('click', () => { closeEvents(); location.href='/'; });
  document.getElementById('claim-tabs').addEventListener('click', (event) => { const id=event.target.closest('button')?.dataset.claimId;if(id){state.activeClaimId=id;renderAll(state);} });
  document.getElementById('challenge-panel').addEventListener('click', setRoundPage);
  document.getElementById('evidence-relation').addEventListener('change',()=>renderAll(state));
  document.getElementById('evidence-search').addEventListener('input',()=>renderAll(state));
  document.getElementById('language-toggle').addEventListener('click',()=>{
    if (state.task.id && ['queued','running'].includes(state.task.status)) return;
    state.language=state.language==='zh'?'en':'zh'; localStorage.setItem('gta-language',state.language); applyStaticLanguage(state.language); renderAll(state); loadReports();
  });
  window.addEventListener('beforeunload',()=>{closeEvents();clearInterval(elapsedTimer);});
}

async function loadHealth() {
  try { state.health=await api.health(); state.error=null; } catch(error) { state.error={...(state.error||{}),health:error.message}; }
  updateSubmit(); renderAll(state);
}

async function loadReports() {
  try { const data=await api.reports(); renderReports(data.reports||[]); } catch { renderReports([]); }
}

function setInputType(inputType) {
  state.inputType=inputType; const isUrl=inputType==='url'; textArea.hidden=isUrl; urlInput.hidden=!isUrl; document.getElementById('char-count').hidden=isUrl;
  const textButton=document.getElementById('input-type-text'); const urlButton=document.getElementById('input-type-url');
  textButton.classList.toggle('active',!isUrl); textButton.setAttribute('aria-selected',String(!isUrl));
  urlButton.classList.toggle('active',isUrl); urlButton.setAttribute('aria-selected',String(isUrl)); formError.textContent=''; updateSubmit();
}
function updateSubmit() { const textLength=textArea.value.trim().length; let valid=textLength>=10&&textLength<=10000; if(state.inputType==='url'){try{const u=new URL(urlInput.value.trim());valid=['http:','https:'].includes(u.protocol)}catch{valid=false}} verifyButton.disabled=!state.health||(state.health.runtimeProfile==='competition'&&state.health.competitionReady===false)||Boolean(state.task.id&&['queued','running'].includes(state.task.status))||!valid; }
function setRoundPage(event) {
  const button=event.target.closest('[data-round-target],[data-round-live]');
  const claimId=button?.dataset.roundClaim;
  if(!claimId)return;
  if(button.dataset.roundLive==='true') delete state.roundPageByClaim[claimId];
  else {
    const target=Number(button.dataset.roundTarget);
    if(!Number.isFinite(target))return;
    state.roundPageByClaim[claimId]=target;
  }
  renderAll(state);
}

async function createTask() {
  const text=textArea.value.trim(); const url=urlInput.value.trim(); formError.textContent='';
  if(state.inputType==='text'&&(text.length<10||text.length>10000)){formError.textContent=t(state.language,'inputError');return;}
  if(state.inputType==='url'){try{const parsed=new URL(url);if(!['http:','https:'].includes(parsed.protocol))throw new Error()}catch{formError.textContent=t(state.language,'urlError');return;}}
  verifyButton.disabled=true;
  try {
    const input=state.inputType==='url'?{inputType:'url',url}:{inputType:'text',text};
    const budgetMode=document.querySelector('[name="challenge-intensity"]:checked')?.value||'medium';
    const created=await api.createTask(input,budgetMode,state.language); state.inputText=text; state.inputUrl=url; state.budgetMode=created.budgetMode||budgetMode; state.task={...state.task,id:created.taskId,status:created.status,createdAt:created.createdAt};
    textArea.disabled=true; urlInput.disabled=true; clearButton.hidden=true; newButton.hidden=false;
    history.replaceState({},'',`/?task=${encodeURIComponent(created.taskId)}`);
    await restoreTask(created.taskId);
  } catch(error) { formError.textContent=error.message; updateSubmit(); }
}

async function restoreTask(taskId) {
  try {
    const snapshot=await api.snapshot(taskId); state.language=snapshot.language||state.language; state.budgetMode=snapshot.budgetMode||state.budgetMode; localStorage.setItem('gta-language',state.language); applyStaticLanguage(state.language); hydrateSnapshot(state,snapshot); state.task.id=taskId; syncBudgetControl();
    textArea.disabled=true; urlInput.disabled=true; clearButton.hidden=true; newButton.hidden=false;
    if(snapshot.status==='completed'){await loadFinalReport(taskId);state.connectionStatus='closed';}
    else if(snapshot.status==='failed'){state.connectionStatus='closed';}
    else connectEvents(taskId,snapshot.lastEventId);
  } catch(error) { state.error={message:error.message}; formError.textContent=error.status===404?t(state.language,'taskMissing'):error.message; state.task={...state.task,id:taskId,status:'interrupted'}; }
  renderAll(state);
}

function connectEvents(taskId,afterId) {
  closeEvents(); state.connectionStatus='connecting'; renderAll(state);
  eventSource=api.events(taskId,afterId);
  eventSource.onopen=()=>{state.connectionStatus='connected';renderAll(state)};
  const eventNames=['task.created','task.started','task.completed','task.failed','task.warning','stage.started','stage.completed','stage.failed','stage.timeout','claim.extracted','claim.started','claim.completed','claim.failed','claim.converged','claim.hard_cap_reached','search.started','search.completed','search.failed','evidence.added','evidence.updated','evidence.rejected','model.role_assigned','model.call_started','model.call_completed','model.call_failed','model.output','challenge.started','challenge.proposed','challenge.self_vetoed','challenge.gave_up','jury.started','jury.verdict','challenge.admitted','challenge.jury_rejected','challenge.duplicate_rejected','challenge.cycle_limit_reached','severity.started','severity.model_scored','severity.completed','final_aggregation.started','final_aggregation.model_scored','final_aggregation.completed','truth_score.ready','audit.anchor_started','audit.anchor_completed','report.ready'];
  for(const name of eventNames) eventSource.addEventListener(name,(message)=>handleEvent(message));
  eventSource.onerror=()=>{
    if(['completed','failed'].includes(state.task.status)){closeEvents();return;}
    state.connectionStatus='reconnecting';renderAll(state);
    clearTimeout(reconnectTimer); reconnectTimer=setTimeout(()=>recoverConnection(taskId),2500);
  };
}

async function handleEvent(message) {
  try {
    const event=JSON.parse(message.data); reduceEvent(state,event);
    if(event.type==='task.completed'||event.type==='report.ready') await loadFinalReport(state.task.id);
    if(event.type==='task.failed') closeEvents();
  } catch(error) {
    pushFrontendWarning(error); renderWarnings(state); return;
  }
  try { renderAll(state); } catch(error) { pushFrontendWarning(error); renderWarnings(state); }
}

function pushFrontendWarning(error) {
  const prefix=state.language==='zh'?'前端未能处理事件':'Failed to process frontend event';
  const message=`${prefix}：${error.message}`;
  if(state.warnings.at(-1)?.message!==message) state.warnings.push({message});
}

async function recoverConnection(taskId) {
  try {
    const snapshot=await api.snapshot(taskId); state.language=snapshot.language||state.language; applyStaticLanguage(state.language); hydrateSnapshot(state,snapshot);
    if(snapshot.status==='completed'){await loadFinalReport(taskId);closeEvents();}
    else if(snapshot.status==='failed')closeEvents();
    else connectEvents(taskId,state.lastEventId);
  } catch(error){state.warnings.push({message:`${state.language==='zh'?'连接恢复失败':'Connection recovery failed'}：${error.message}`});renderAll(state)}
}

async function loadFinalReport(taskId) {
  try { const report=await api.report(taskId); state.language=report.outputLanguage||state.language; localStorage.setItem('gta-language',state.language); applyStaticLanguage(state.language); reconcileReport(state,report); closeEvents(); state.connectionStatus='closed'; await loadReports(); } catch(error) { if(error.status!==409)state.warnings.push({message:`${state.language==='zh'?'最终报告加载失败':'Failed to load final report'}：${error.message}`}); }
}
async function loadReportById(reportId) { try { const report=await api.reportById(reportId); state.language=report.outputLanguage||state.language; localStorage.setItem('gta-language',state.language); applyStaticLanguage(state.language); reconcileReport(state,report); state.task={...state.task,id:`report:${reportId}`,status:'completed',createdAt:report.createdAt}; syncBudgetControl(); } catch(error){formError.textContent=error.message} }
function syncBudgetControl(){const selected=document.querySelector(`[name="challenge-intensity"][value="${state.budgetMode}"]`);if(selected)selected.checked=true}
function closeEvents(){if(eventSource){eventSource.close();eventSource=null}clearTimeout(reconnectTimer)}
