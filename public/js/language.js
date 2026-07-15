const TEXT = {
  zh: {
    subtitle:'去中心化事实核验法庭',intensity:'质疑强度',checking:'检查中',online:'服务在线',offline:'服务离线',reports:'历史卷宗',inputTitle:'提交待核验陈述',inputDescription:'先质疑，再相信。提交新闻、公共声明或公开网页，由证据与多模型交叉核验形成可追溯判决。',placeholder:'粘贴新闻、社交媒体言论或公共声明（10–10000 字符）',urlError:'请输入有效的公开 HTTP/HTTPS 网页链接。',verify:'提交核验',clear:'清空',newVerification:'新建案件',models:'模型合议席',challenge:'公开庭审',indictment:'争议事项',activity:'实时书记员',evidence:'证据卷宗',recentReports:'最近卷宗',searchSource:'搜索来源',allRelations:'全部关系',supports:'支持',refutes:'反驳',context:'背景',unknown:'未知',loading:'加载中…',notConnected:'未连接',scoreReason:'判决摘要',whyHigher:'为何不能更高',whyLower:'为何不能更低',finalVerdicts:'三模型终审',auditReport:'数字签署与报告',openSource:'打开来源',evidenceWaiting:'正在检索证据，新的来源将加入当前卷宗。',evidenceEmpty:'当前筛选无匹配证据。检索失败会在实时书记员与可靠性提示中单独披露。',relationSummary:'与待核验 Claim 的关系',view:'查看',noReports:'暂无已完成卷宗',inputError:'请输入 10–10000 字符的可核验完整陈述。',taskMissing:'任务不存在，服务可能已重启。'
  },
  en: {
    subtitle:'Decentralized fact verification court',intensity:'Challenge intensity',checking:'Checking',online:'Service online',offline:'Service offline',reports:'Case archive',inputTitle:'Submit a statement for verification',inputDescription:'Trust, after challenge. Submit news, a public statement, or a public webpage for evidence-led multi-model verification.',placeholder:'Paste a news item, social post, or public statement (10–10000 characters)',urlError:'Enter a valid public HTTP/HTTPS webpage URL.',verify:'Submit case',clear:'Clear',newVerification:'New case',models:'Model bench',challenge:'Open hearing',indictment:'Disputed matters',activity:'Live clerk',evidence:'Evidence docket',recentReports:'Recent cases',searchSource:'Search sources',allRelations:'All relations',supports:'Supports',refutes:'Refutes',context:'Context',unknown:'Unknown',loading:'Loading…',notConnected:'Disconnected',scoreReason:'Verdict summary',whyHigher:'Why not higher',whyLower:'Why not lower',finalVerdicts:'Three-model final review',auditReport:'Digital signature and reports',openSource:'Open source',evidenceWaiting:'Searching for evidence. New sources will enter the current docket.',evidenceEmpty:'No evidence matches the current filters. Search failures are disclosed separately in the live clerk and reliability notices.',relationSummary:'Relationship to the claim',view:'View',noReports:'No completed cases',inputError:'Enter a complete verifiable statement containing 10–10000 characters.',taskMissing:'Task not found. The service may have restarted.'
  },
};

export function t(language, key) { return TEXT[language]?.[key] || TEXT.zh[key] || key; }

export function applyStaticLanguage(language) {
  document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';
  setText('app-subtitle',t(language,'subtitle')); setText('reports-link',t(language,'reports')); setText('input-title',t(language,'inputTitle'));
  setText('input-description',t(language,'inputDescription')); setText('verify-button-label',t(language,'verify')); setText('clear-button',t(language,'clear'));
  setText('new-button',t(language,'newVerification')); setText('models-title',t(language,'models')); setText('challenge-title',t(language,'challenge'));
  setText('indictment-title',t(language,'indictment')); setText('activity-title',t(language,'activity')); setText('evidence-title',t(language,'evidence'));
  setText('reports-title',t(language,'recentReports')); setText('intensity-label',t(language,'intensity')); setText('language-toggle',language==='zh'?'EN':'中文');
  const textarea=document.getElementById('verification-text'); if(textarea)textarea.placeholder=t(language,'placeholder');
  const search=document.getElementById('evidence-search'); if(search)search.placeholder=t(language,'searchSource');
  const relation=document.getElementById('evidence-relation'); if(relation){const keys=['allRelations','supports','refutes','context','unknown'];[...relation.options].forEach((option,index)=>option.textContent=t(language,keys[index]));}
}
function setText(id,value){const node=document.getElementById(id);if(node)node.textContent=value}
