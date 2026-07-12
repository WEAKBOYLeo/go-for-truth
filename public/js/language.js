const TEXT = {
  zh: {
    subtitle:'多模型对抗式事实核验法庭',checking:'检查中',online:'后端在线',offline:'后端离线',reports:'历史报告',inputTitle:'提交待核验内容',inputDescription:'支持文本片段或普通网页链接；AI 推理通过 Gonka，证据来自实时互联网检索。',placeholder:'粘贴新闻、社交媒体言论或公共声明（10–10000 字符）',urlError:'请输入有效的公开 HTTP/HTTPS 网页链接。',verify:'开始核验',clear:'清空',newVerification:'核验新文本',models:'三模型席位',challenge:'当前质疑与陪审',indictment:'罪证室',activity:'实时活动流',evidence:'证据室',recentReports:'最近报告',searchSource:'搜索来源',allRelations:'全部关系',supports:'支持',refutes:'反驳',context:'背景',unknown:'未知',loading:'加载中…',notConnected:'未连接',scoreReason:'评分理由',whyHigher:'为何不能更高',whyLower:'为何不能更低',finalVerdicts:'三模型终审',auditReport:'审计与报告',openSource:'打开来源',evidenceWaiting:'正在检索…',evidenceEmpty:'当前筛选下无证据；检索失败会在活动流和警告区单独显示。',relationSummary:'与待核验文本的关系',view:'查看',noReports:'暂无报告',inputError:'请输入 10–10000 字符的可核验完整陈述。',taskMissing:'任务不存在，服务可能已重启。'
  },
  en: {
    subtitle:'Adversarial multi-model fact verification court',checking:'Checking',online:'Backend online',offline:'Backend offline',reports:'Reports',inputTitle:'Submit content for verification',inputDescription:'Supports text or a public webpage URL. AI reasoning runs through Gonka with real-time web evidence.',placeholder:'Paste a news item, social post, or public statement (10–10000 characters)',urlError:'Enter a valid public HTTP/HTTPS webpage URL.',verify:'Start verification',clear:'Clear',newVerification:'Verify new text',models:'Three model seats',challenge:'Current challenge and jury',indictment:'Indictment room',activity:'Live activity',evidence:'Evidence room',recentReports:'Recent reports',searchSource:'Search sources',allRelations:'All relations',supports:'Supports',refutes:'Refutes',context:'Context',unknown:'Unknown',loading:'Loading…',notConnected:'Disconnected',scoreReason:'Why this score',whyHigher:'Why not higher',whyLower:'Why not lower',finalVerdicts:'Final model verdicts',auditReport:'Audit and reports',openSource:'Open source',evidenceWaiting:'Searching for evidence…',evidenceEmpty:'No evidence matches this filter. Search failures are shown separately in activity and warnings.',relationSummary:'Relationship to the claim',view:'View',noReports:'No reports',inputError:'Enter a complete verifiable statement containing 10–10000 characters.',taskMissing:'Task not found. The service may have restarted.'
  },
};

export function t(language, key) { return TEXT[language]?.[key] || TEXT.zh[key] || key; }

export function applyStaticLanguage(language) {
  document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';
  setText('app-subtitle',t(language,'subtitle')); setText('reports-link',t(language,'reports')); setText('input-title',t(language,'inputTitle'));
  setText('input-description',t(language,'inputDescription')); setText('verify-button',t(language,'verify')); setText('clear-button',t(language,'clear'));
  setText('new-button',t(language,'newVerification')); setText('models-title',t(language,'models')); setText('challenge-title',t(language,'challenge'));
  setText('indictment-title',t(language,'indictment')); setText('activity-title',t(language,'activity')); setText('evidence-title',t(language,'evidence'));
  setText('reports-title',t(language,'recentReports')); setText('language-toggle',language==='zh'?'EN':'中文');
  const textarea=document.getElementById('verification-text'); if(textarea)textarea.placeholder=t(language,'placeholder');
  const search=document.getElementById('evidence-search'); if(search)search.placeholder=t(language,'searchSource');
  const relation=document.getElementById('evidence-relation'); if(relation){const keys=['allRelations','supports','refutes','context','unknown'];[...relation.options].forEach((option,index)=>option.textContent=t(language,keys[index]));}
}
function setText(id,value){const node=document.getElementById(id);if(node)node.textContent=value}
