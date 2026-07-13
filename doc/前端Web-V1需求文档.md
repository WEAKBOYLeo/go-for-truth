# Gonka Truth Agent 前端 Web V1 需求文档

> 文档版本：V1.0  
> 文档状态：待开发  
> 项目目录：`/home/lrt-asus/project/code/go-for-truth`  
> 现有后端目录：`demo/`  
> 目标：在现有 Gonka Truth Agent V3 核验内核上，建设可提交文本、实时观看三模型对抗核验过程、查看证据室与罪证室、最终读取 Truth Score 的 Web Demo。

---

## 1. 背景

现有项目已具备以下核心能力：

- 文本或 URL 输入；
- Claim 提取；
- Evidence Room 构建；
- 多模型独立验证；
- V3 质疑者轮转与双陪审机制；
- 罪证室准入、驳回和收敛记录；
- 每条罪证的质疑分、严重性分和风险影响分；
- 三模型终审聚合；
- Truth Score、Verification Confidence、Verdict 和可靠性降级信息；
- JSON、Markdown、HTML 报告；
- 报告哈希、证据哈希、模型调用轨迹和 Request ID 审计信息；
- `POST /verify`、`GET /reports`、`GET /reports/:id`、`GET /health` HTTP API。

当前主要缺口是没有交互式前端，并且 `POST /verify` 为同步接口：前端必须等待完整核验结束后才能一次性取得报告，无法实时展示证据检索、模型角色轮转、质疑、辩护、罪证准入和终审过程。

Web V1 需要把现有核验内核从“运行后查看报告”升级为“核验过程可观看、可理解、可审计”的产品体验。

---

## 2. 产品定位

Web V1 是一个面向演示和普通用户的实时事实核验工作台。

用户输入一段待核验文本后，系统应像一次公开庭审一样逐步展示：

```text
提交待核验文本
  → 提取可核验 Claims
  → 检索并建立证据室
  → 三个模型独立验证
  → 模型轮流担任质疑者和陪审/辩护者
  → 候选质疑被准入、驳回或判重
  → 形成罪证室
  → 三模型评估每条罪证的严重性
  → 三模型终审
  → 输出 Truth Score 与完整解释
```

产品核心不是只展示一个真假分数，而是让用户清楚看到：

1. 系统核验了哪些事实声明；
2. 三个模型当前分别承担什么角色；
3. 哪个模型正在质疑，质疑内容是什么；
4. 哪两个模型正在辩护或陪审，分别如何判断；
5. 系统找到了哪些证据，证据支持还是反驳 Claim；
6. 哪些质疑进入罪证室，哪些质疑被驳回以及原因；
7. 每条罪证的质疑分和严重分是多少；
8. 最终 Truth Score 为什么是这个值；
9. 当前运行是否存在单模型模拟身份、检索失败、模型 fallback 或 Request ID 缺失等降级。

---

## 3. V1 目标与成功标准

### 3.1 核心目标

Web V1 必须完成以下最小闭环：

- 用户可打开网页；
- 用户可输入一段文本并发起核验；
- 核验任务在后台异步执行；
- 页面无需刷新即可实时接收任务事件；
- 页面实时展示整体阶段、当前 Claim、证据室变化和模型活动；
- 页面明确展示三模型中谁在质疑、谁在辩护/陪审；
- 页面实时展示罪证室候选质疑的准入或驳回过程；
- 已准入罪证展示质疑分、严重分和风险影响分；
- 核验完成后展示 Truth Score、Verdict、Verification Confidence、三模型终审分数和关键解释；
- 用户可查看完整报告与审计信息；
- 运行失败或降级时必须明确披露，不能把模拟或失败结果包装成真实多模型结论。

### 3.2 产品成功标准

一次完整演示中，观察者不阅读代码也能回答：

- 输入内容被拆成了哪些 Claim；
- 当前运行到哪个阶段；
- 当前哪个模型是质疑者；
- 当前哪两个模型是陪审/辩护者；
- 证据室新增了什么证据；
- 哪条质疑进入了罪证室，为什么进入；
- 哪条质疑被驳回，为什么驳回；
- 每条罪证的质疑有效性与严重性如何；
- 三个终审模型分别给了多少分；
- 最终 Truth Score、Verdict 和 Verification Confidence 是多少；
- 本次结果是否存在技术降级或可信度限制。

---

## 4. 用户与核心场景

### 4.1 目标用户

Web V1 优先服务：

- 比赛评委和 Demo 观众；
- 新闻、社交媒体和公共议题的信息消费者；
- 社区管理员；
- 内容创作者、编辑和研究人员；
- DAO 治理参与者；
- 项目开发和测试人员。

### 4.2 核心用户故事

#### 用户故事 1：提交文本

作为用户，我希望粘贴一段新闻、社交媒体言论或公共声明并开始核验，以便判断其中事实内容的可信度。

#### 用户故事 2：观看实时核验

作为用户，我希望核验过程中持续看到新的阶段、模型活动和证据，而不是面对一个长时间无响应的加载页面。

#### 用户故事 3：理解模型角色

作为用户，我希望明确知道三个模型当前谁在质疑、谁在陪审或辩护，以及它们各自输出了什么结论。

#### 用户故事 4：查看证据室

作为用户，我希望实时查看证据来源、摘要、与 Claim 的关系和质量信息，以便自行复核模型是否有证据依据。

#### 用户故事 5：查看罪证室

作为用户，我希望看到候选质疑如何被提出、如何经过双模型陪审，以及哪些质疑最终进入罪证室。

#### 用户故事 6：理解最终分数

作为用户，我希望看到 Truth Score、Verification Confidence、Verdict、三模型终审意见，以及“为什么不是更高分/更低分”。

#### 用户故事 7：识别降级

作为用户，我希望系统明确告诉我本次是否为 Gonka Live、是否使用真实独立模型、是否有检索或模型调用失败，以免误解结果可信度。

---

## 5. V1 范围

### 5.1 必做范围

| 模块 | V1 要求 |
| --- | --- |
| 文本输入 | 支持粘贴和编辑文本，提交后创建异步核验任务 |
| 任务状态 | 展示排队、运行中、完成、失败、取消/断连状态 |
| 阶段时间线 | 实时展示 Claim 提取、证据检索、先验验证、质疑陪审、严重性评分、终审、报告生成等阶段 |
| Claim 导航 | 展示已提取 Claim，允许切换查看每条 Claim 的独立过程 |
| 三模型席位 | 固定展示三个模型，实时标记质疑者、陪审/辩护者、严重性评估者、终审者和当前状态 |
| 实时活动流 | 按时间展示模型开始、输出、证据新增、质疑结果和阶段完成事件 |
| 证据室 | 实时追加证据，展示来源、摘要、关系、质量、检索状态和引用关系 |
| 罪证室 | 实时展示候选质疑、陪审分、准入/驳回结果和收敛状态 |
| 双评分 | 对罪证展示质疑分与严重分；可同时展示风险影响分 |
| 最终结果 | 展示 Truth Score、Verdict、Verification Confidence、终审三模型分数和解释 |
| 降级披露 | 展示运行模式、模型独立性、fallback、检索失败、Request ID 缺失和可靠性限制 |
| 报告入口 | 支持查看 JSON/Markdown/HTML 报告或下载对应文件 |
| 历史记录 | 展示最近核验任务，允许重新打开已完成报告 |

### 5.2 V1 暂不包含

- 用户账号、登录和权限体系；
- 图片、视频、OCR 和深伪检测；
- 钱包连接；
- 用户主动发起链上交易；
- 多人协作和评论；
- 人工修改模型裁决；
- 自定义模型、阈值和搜索预算的完整管理后台；
- 浏览器插件、Telegram/Discord Bot；
- 移动端原生 App；
- 多任务并行管理控制台；
- 国际化完整支持。

V1 页面需适配常见桌面浏览器；移动端保证基本可阅读，不要求完整桌面级实时布局。

---

## 6. 核心概念与展示口径

### 6.1 Claim

Claim 是从用户输入中抽取出的最小可核验事实声明。页面必须展示：

- Claim 编号和原文；
- 类型；
- 重要性；
- 可核验性；
- 当前处理状态；
- Claim 级先验分；
- 证据数量；
- 罪证数量；
- 是否达到质疑饱和；
- 是否因硬上限被强制停止。

### 6.2 证据室（Evidence Room）

证据室是所有模型共享的证据集合。页面不得把模型记忆或无引用结论伪装成外部证据。

每条证据至少展示：

- Evidence ID；
- 标题；
- 域名和来源名称；
- URL；
- 摘要；
- 与当前 Claim 的关系：`supports`、`refutes`、`context`、`unknown`；
- 来源等级或质量分；
- 相关性分；
- 检索时间；
- 引入该证据的阶段或 Meta-Verdict；
- 内容哈希的缩略值；
- 是否被某个质疑、陪审意见或终审引用。

### 6.3 质疑者

质疑者负责针对当前 Claim 提出一个新的、原子化的质疑点。页面应展示：

- 当前质疑者模型；
- 候选质疑文本；
- 质疑者自评分；
- 引用证据；
- 当前状态：生成中、自查中、等待陪审、已准入、已驳回、已判重。

### 6.4 陪审/辩护者

现有 V3 内核中的两个 Juror 在产品表达上可以称为“陪审/辩护者”：它们不预设 Claim 一定为真，而是独立检查质疑是否成立、是否重复，并尝试阻止证据不足的质疑进入罪证室。

页面必须分别展示两位陪审模型的：

- 模型身份；
- 判断状态；
- 置信分；
- 是否认为重复；
- 简要理由；
- 引用证据；
- Request ID 或不可用标记。

两个陪审意见必须分开显示，不能只展示平均分。

### 6.5 罪证室（Indictment Room）

罪证室只保存经过准入规则的质疑条目。页面应同时保留未准入记录，使过程可审计。

候选质疑可能产生以下结果：

| 状态 | 页面文案 | 含义 |
| --- | --- | --- |
| `admitted` | 已进入罪证室 | 通过自查和陪审准入 |
| `self_vetoed` | 质疑者自我否决 | 质疑者自评分低于阈值 |
| `jury_rejected` | 陪审驳回 | 两位陪审平均分低于准入阈值 |
| `duplicate_rejected` | 重复质疑 | 至少一位陪审判定与已有罪证实质重复 |

### 6.6 质疑分

前端统一使用“质疑分”表达 `challengeValidityScore`，即该质疑成立的可信程度。

当前后端计算口径：

```text
质疑分 = (质疑者自评分 + 陪审平均分) / 2
```

展示要求：

- 分值范围 0–100；
- 同时展示质疑者自评分、陪审 1 分、陪审 2 分和陪审平均分；
- 若后端尚未产生最终 `challengeValidityScore`，运行中可先展示当前可用分值并标记“评估中”；
- 不得把质疑分解释为 Claim 的虚假概率。

### 6.7 严重分

前端统一使用“严重分”表达 `challengeSeverityScore` 或 `severity.avgScore`，表示该质疑若成立，对整个事件真实性的边际影响。

展示要求：

- 分值范围 0–100；
- 展示三个模型各自的严重性评分；
- 展示平均严重分；
- 展示分歧等级：`low`、`medium`、`high`；
- 严重分未完成前显示“待量刑/评估中”，不得默认显示 0。

### 6.8 风险影响分

风险影响分对应 `riskImpactScore`，由质疑有效性和严重性共同决定。V1 可作为罪证卡片的辅助指标展示，但不能替代质疑分和严重分。

### 6.9 Truth Score

Truth Score 是事件级最终真实性评分，范围 0–100。页面必须明确：

- Truth Score 衡量“事实内容与证据支持下的真实性程度”；
- Truth Score 不等于 Verification Confidence；
- 若系统降级，主要降低 Verification Confidence 和结论可靠性，不应静默篡改语义 Truth Score；
- 多 Claim 输入应提供 Claim 级分解，避免总分掩盖高风险错误。

### 6.10 Verification Confidence

Verification Confidence 表示系统对当前 Truth Score 判断的把握程度。页面与 Truth Score 并列但视觉层级次于 Truth Score，并展示可靠性限制原因。

---

## 7. 页面信息架构

Web V1 建议包含两个主页面：

1. 核验工作台 `/` 或 `/verify`；
2. 历史报告页 `/reports`，报告详情可使用 `/reports/:id`。

### 7.1 核验工作台整体布局

桌面端建议采用以下布局：

```text
┌────────────────────────────────────────────────────────────────────┐
│ 顶部导航：Logo / 系统状态 / 运行模式 / 历史报告                  │
├────────────────────────────────────────────────────────────────────┤
│ 输入区：多行文本框 / 示例 / 开始核验按钮                          │
├────────────────────────────────────────────────────────────────────┤
│ 任务摘要：阶段、耗时、Claim 进度、证据数、罪证数、实时连接状态    │
├────────────────────────────────────────────────────────────────────┤
│ Claim 导航：Claim 1 | Claim 2 | Claim 3                            │
├──────────────────────────────┬─────────────────────────────────────┤
│ 左侧主舞台                   │ 右侧实时活动流                      │
│ - 三模型席位                 │ - 阶段事件                          │
│ - 当前质疑/陪审过程          │ - 模型输出                          │
│ - 罪证室                     │ - 证据新增                          │
├──────────────────────────────┴─────────────────────────────────────┤
│ 证据室：可筛选证据卡片/表格                                      │
├────────────────────────────────────────────────────────────────────┤
│ 最终判决：Truth Score / Confidence / 三模型终审 / Why             │
└────────────────────────────────────────────────────────────────────┘
```

页面在任务开始前只展示输入区和产品说明；任务创建后展开实时工作台；任务完成后展开最终判决区。

---

## 8. 详细功能需求

## 8.1 顶部导航与系统状态

### 展示内容

- 产品名称：`Gonka Truth Agent`；
- 产品副标题：例如“多模型对抗式事实核验法庭”；
- 后端连接状态：在线、离线、检查中；
- 当前运行模式：`gonka_live`、`gonka_partial`、`model_routing_debug`、`pi_models`、`mock`；
- 历史报告入口。

### 交互要求

- 页面加载时调用 `/health`；
- 后端不可用时禁用提交按钮，并给出明确错误；
- `mock`、debug 或 partial 模式使用醒目但不阻断操作的状态徽标；
- 用户可点击运行模式查看说明。

## 8.2 文本输入区

### 输入能力

- 多行文本框；
- 支持中文和英文；
- 支持换行；
- V1 只接受文本，URL 可作为文本内容粘贴，但不在主交互中承诺完整 URL 抓取体验；
- 建议字符限制：10–10,000 字符；
- 显示实时字符数。

### 操作

- 主按钮：`开始核验`；
- 次按钮：`清空`；
- 可提供 2–3 个示例文本快速填充；
- 提交后输入框锁定，防止当前任务输入被误改；
- 任务完成或失败后提供 `核验新文本`。

### 校验

- 空文本不可提交；
- 少于最小字符数时提示“请输入可核验的完整陈述”；
- 超出最大字符数时阻止提交；
- 不在前端提供 `mock: true` 作为普通用户默认选项。

## 8.3 任务创建与异步执行

现有同步 `POST /verify` 不满足实时体验。V1 后端应新增异步任务接口。

建议流程：

```text
POST /api/verifications
  → 返回 taskId、status、eventsUrl

GET /api/verifications/:taskId/events
  → SSE 持续推送实时事件

GET /api/verifications/:taskId
  → 返回任务当前快照，用于刷新恢复和断线补偿

GET /api/verifications/:taskId/report
  → 任务完成后返回最终完整报告
```

创建任务成功后，页面立即进入运行状态，不等待最终报告返回。

## 8.4 任务摘要栏

实时展示：

- 任务 ID；
- 当前总状态；
- 当前阶段；
- 已运行时间；
- Claim 处理进度，例如 `2 / 3`；
- 证据数量；
- 已准入罪证数量；
- 被驳回质疑数量；
- 模型调用次数；
- SSE 连接状态。

阶段建议映射：

| 后端阶段 | 前端名称 |
| --- | --- |
| `normalize_input` | 整理输入 |
| `extract_claims` | 提取事实声明 |
| `query_plan` | 规划证据检索 |
| `evidence_room` | 建立证据室 |
| `verifier_and_challenge` | 独立验证与初步质疑 |
| `rebuttals` | 证据辩护 |
| `follow_up_search` | 补充证据检索 |
| `v3_challenge_jury` | 质疑与双陪审 |
| `severity` | 罪证严重性评估 |
| `final_aggregation` | 三模型终审 |
| `anchor` | 审计锚定 |
| `report_write` | 生成报告 |

## 8.5 Claim 导航与详情

Claim 提取完成后，页面实时生成 Claim 标签页或侧边导航。

每个 Claim 标签展示：

- `Claim 1`；
- 简短文本；
- 状态图标；
- 证据数；
- 罪证数；
- Claim 级先验分或最终语义分。

点击 Claim 后，三模型席位、证据室和罪证室优先过滤到该 Claim。用户可切换“当前 Claim”和“全部事件”视角。

## 8.6 三模型席位

页面固定展示三个模型席位：Model A、Model B、Model C。真实名称可由 `v3Protocol.participants` 提供。

每个席位至少展示：

- 模型标签；
- Provider / Model ID；
- 是否为真实独立身份；
- 当前角色；
- 当前状态；
- 当前正在处理的 Claim；
- 最近一次输出摘要；
- 最近一次分数；
- Request ID；
- 调用耗时；
- fallback 或失败状态。

角色状态包括：

- `等待中`；
- `先验验证者`；
- `质疑者`；
- `陪审/辩护者`；
- `严重性评估者`；
- `终审者`；
- `已完成`；
- `失败/降级`。

视觉要求：

- 当前质疑者使用明显的攻击/质疑色；
- 两位陪审/辩护者使用中立审查色；
- 不使用“模型 A 永远质疑、模型 B 永远辩护”的固定表达，因为 V3 角色会轮转；
- 轮转时角色标签应实时变化；
- 同模型模拟多个身份时必须显示“模拟身份/非独立模型”警告。

## 8.7 实时活动流

活动流按事件时间倒序或正序展示，默认自动滚动到最新事件；用户手动向上滚动后暂停自动跟随，并提供“回到最新”。

事件类型至少包括：

- 任务创建；
- 阶段开始、完成、失败；
- Claim 提取；
- 检索开始和完成；
- 证据新增；
- 模型调用开始；
- 模型角色变化；
- 模型输出；
- 候选质疑提出；
- 质疑者自我否决；
- 陪审意见返回；
- 质疑准入罪证室；
- 质疑被陪审驳回；
- 重复质疑驳回；
- Claim 达到饱和；
- Claim 因硬上限停止；
- 严重性评分更新；
- 终审分数返回；
- Truth Score 生成；
- 审计锚定和报告完成；
- warning、fallback、timeout 和 error。

每条活动应包含时间、阶段、模型、Claim 和简短描述。技术详情可折叠查看。

## 8.8 实时证据室

### 展示方式

证据室可采用卡片列表或表格，支持按以下条件筛选：

- 当前 Claim / 全部 Claim；
- 支持、反驳、背景、未知；
- 来源等级；
- 是否被模型引用；
- 搜索关键词；
- 最新新增。

### 证据卡片

每张卡片展示：

- 来源标题；
- 域名；
- 关系徽标；
- 质量分和相关性分；
- 内容摘要；
- 对应 Claim；
- 被哪些模型或罪证引用；
- 外链按钮；
- 折叠的 Evidence ID、Hash、检索时间和 Query ID。

### 实时行为

- 收到 `evidence.added` 事件后立即插入卡片；
- 新证据短暂高亮；
- 已存在证据更新关系或质量时原位更新，不重复插入；
- 检索失败显示失败事件，不得错误显示成“未发现证据”；
- 证据室为空时根据状态区分“正在检索”“检索无结果”“检索失败”。

## 8.9 实时质疑与陪审舞台

舞台用于展示当前一轮的完整过程。

建议结构：

```text
当前 Claim
  ↓
质疑者卡片
- 模型
- 候选质疑
- 自评分
- 引用证据
  ↓
双陪审卡片
- Juror 1：分数、理由、是否重复
- Juror 2：分数、理由、是否重复
  ↓
准入裁决
- admitted / self_vetoed / jury_rejected / duplicate_rejected
```

运行中应使用逐步状态，不应等待整轮结束后一次性显示。

## 8.10 罪证室

### 已准入罪证

每条罪证卡片展示：

- 罪证 ID；
- 对应 Claim；
- 质疑文本；
- 发起模型；
- 轮次；
- 质疑者自评分；
- 两位陪审分；
- 陪审平均分；
- 质疑分；
- 三个严重性原始分；
- 平均严重分；
- 严重性分歧等级；
- 风险影响分；
- 引用证据；
- 准入时间；
- 罪证哈希。

排序默认按风险影响分降序；运行中尚未完成严重性评分的条目按准入时间排列并标注“等待严重性评估”。

### 未准入质疑

使用独立的“驳回记录”区域，支持按 `self_vetoed`、`jury_rejected`、`duplicate_rejected` 筛选。每条记录展示质疑文本、发起模型、驳回原因和重复目标。

### 收敛状态

每个 Claim 展示：

- 已执行轮次；
- 本轮质疑者；
- 是否新增罪证；
- 是否达到饱和；
- 是否由硬上限强制停止；
- 强制停止时显示“结论建议人工复核”。

## 8.11 严重性评分阶段

进入 `severity` 阶段后，页面逐条更新罪证卡片：

- 哪个模型正在评估；
- 已返回的严重分；
- 尚未返回的模型；
- 当前平均值；
- 最终分歧等级。

三个评分必须保留原始值，不得只展示平均值。

## 8.12 最终判决区

任务完成后展示完整结果。

### 核心结果

- Truth Score：0–100，页面最突出元素；
- Verdict：人类可理解标签；
- Verification Confidence；
- 可靠性等级；
- 运行模式；
- 总耗时；
- Claim 数、证据数、罪证数。

### 三模型终审

每个终审模型展示：

- 模型身份；
- 最终分数；
- Atomic 理由；
- Request ID；
- 与最终聚合分的差异。

同时展示终审一致性：`high`、`medium`、`low`、`disputed`。若为 `disputed`，必须醒目提示“模型终审存在显著分歧”。

### 解释区

展示：

- 核心结论摘要；
- `Why not higher?`；
- `Why not lower?`；
- Claim 级 Truth Score 分解；
- 关键支持证据；
- 关键反驳证据；
- 最高风险罪证；
- 未核实或不确定部分；
- Verifier 先验判断与终审是否存在方向冲突。

### 分数语义

前端分段标签应由后端 `scoreSemantics` 或统一映射提供，避免前后端各自维护冲突的阈值。若后端未提供，V1 可使用项目现有统一 Verdict 映射，但必须保持与报告一致。

## 8.13 降级与可靠性披露

页面必须展示 `degradationStatus` 和 `reliabilityStatus`，并将以下情况明确告知用户：

- `mock` 模式；
- 非 Gonka Live；
- 同模型多身份；
- 模型身份非独立；
- 模型调用 fallback；
- 模型调用失败或超时；
- 检索失败；
- Request ID 缺失；
- V3 质疑循环未饱和并触发硬上限；
- 报告锚定未上链；
- Verification Confidence 被 Reliability Gate 限制。

严重降级不能只放在页面底部。结果区顶部必须有摘要警告。

推荐文案示例：

> 本次运行使用 `model_routing_debug`，三个法庭身份实际由同一模型模拟。结果可用于流程演示和调试，不能作为独立多模型共识证明。

## 8.14 报告与审计

任务完成后提供：

- 查看完整报告；
- 查看 JSON；
- 查看 Markdown；
- 查看 HTML；
- 复制 Report ID；
- 复制 Report Hash；
- 查看 Evidence Room Hash；
- 查看 Indictment Room Hash；
- 查看 Gonka Request IDs；
- 查看链上或本地 Anchor 状态。

Hash 默认缩略显示，点击可复制完整值。

## 8.15 历史报告

历史页展示：

- Report ID；
- 输入摘要；
- 创建时间；
- Truth Score；
- Verdict；
- 运行模式；
- 可靠性/降级标识；
- 查看详情按钮。

支持按创建时间倒序。V1 不要求分页复杂度，可先限制最近 50 条。

---

## 9. 实时通信与后端事件需求

## 9.1 技术路线

V1 推荐使用 **Server-Sent Events（SSE）**：

- 核验过程主要是服务端单向推送；
- 浏览器原生支持；
- 比 WebSocket 更简单；
- 支持自动重连；
- 易于与现有 Node HTTP Server 集成；
- 最终报告仍通过普通 HTTP 获取。

若未来需要用户中途干预、暂停或人工裁决，再评估 WebSocket。

## 9.2 任务接口建议

### 创建任务

```http
POST /api/verifications
Content-Type: application/json

{
  "text": "待核验文本",
  "budgetMode": "normal"
}
```

返回：

```json
{
  "taskId": "verify_xxx",
  "status": "queued",
  "createdAt": "2026-07-12T00:00:00.000Z",
  "eventsUrl": "/api/verifications/verify_xxx/events",
  "snapshotUrl": "/api/verifications/verify_xxx",
  "reportUrl": "/api/verifications/verify_xxx/report"
}
```

### 获取任务快照

```http
GET /api/verifications/:taskId
```

快照至少包含：

```json
{
  "taskId": "verify_xxx",
  "status": "running",
  "currentStage": "v3_challenge_jury",
  "createdAt": "...",
  "startedAt": "...",
  "updatedAt": "...",
  "progress": {
    "claimsTotal": 3,
    "claimsCompleted": 1,
    "evidenceCount": 12,
    "indictmentCount": 2,
    "rejectionCount": 4
  },
  "partialReport": {}
}
```

### 订阅事件

```http
GET /api/verifications/:taskId/events
Accept: text/event-stream
```

### 获取最终报告

```http
GET /api/verifications/:taskId/report
```

任务未完成时返回 `409 report_not_ready`；完成后返回现有 V3 Report JSON。

## 9.3 事件通用结构

所有事件使用统一 Envelope：

```ts
type VerificationEvent = {
  id: string;                // 单调递增或可恢复的事件 ID
  taskId: string;
  reportId?: string;
  type: string;
  timestamp: string;
  stage?: string;
  claimId?: string;
  model?: {
    label: string;
    providerId?: string;
    modelId?: string;
    role?: string;
    realIdentity?: boolean;
  };
  payload: Record<string, unknown>;
};
```

要求：

- 每个事件有唯一 `id`；
- 服务端支持 `Last-Event-ID` 或等价机制补发遗漏事件；
- 前端按事件 ID 去重；
- 事件顺序应与同一任务的实际发生顺序一致；
- 事件中不得包含 API Key、完整 Prompt、密钥库路径等敏感信息。

## 9.4 V1 必需事件类型

### 任务事件

```text
task.created
task.started
task.completed
task.failed
task.warning
```

### 阶段事件

```text
stage.started
stage.completed
stage.failed
stage.timeout
```

### Claim 事件

```text
claim.extracted
claim.started
claim.completed
claim.failed
claim.converged
claim.hard_cap_reached
```

### 证据事件

```text
search.started
search.completed
search.failed
evidence.added
evidence.updated
evidence.rejected
```

### 模型事件

```text
model.role_assigned
model.call_started
model.call_completed
model.call_failed
model.output
```

### 质疑与陪审事件

```text
challenge.started
challenge.proposed
challenge.self_vetoed
jury.started
jury.verdict
challenge.admitted
challenge.jury_rejected
challenge.duplicate_rejected
```

### 严重性与终审事件

```text
severity.started
severity.model_scored
severity.completed
final_aggregation.started
final_aggregation.model_scored
final_aggregation.completed
truth_score.ready
```

### 审计事件

```text
audit.anchor_started
audit.anchor_completed
report.ready
```

## 9.5 核心事件示例

### 质疑提出

```json
{
  "id": "evt_102",
  "taskId": "verify_xxx",
  "type": "challenge.proposed",
  "timestamp": "2026-07-12T00:01:22.000Z",
  "stage": "v3_challenge_jury",
  "claimId": "claim_001",
  "model": {
    "label": "judge_a",
    "role": "challenger",
    "realIdentity": true
  },
  "payload": {
    "round": 0,
    "challengeText": "损失金额仅来自未署名的二手报道。",
    "challengerSelfScore": 78,
    "citedEvidenceIds": ["ev_003"]
  }
}
```

### 陪审意见

```json
{
  "id": "evt_107",
  "taskId": "verify_xxx",
  "type": "jury.verdict",
  "timestamp": "2026-07-12T00:01:35.000Z",
  "claimId": "claim_001",
  "model": {
    "label": "judge_b",
    "role": "juror"
  },
  "payload": {
    "round": 0,
    "confidenceScore": 72,
    "isDuplicate": false,
    "reasonClaim": "现有证据没有提供可验证的原始损失数据。",
    "citedEvidenceIds": ["ev_003", "ev_006"],
    "requestId": "req_xxx"
  }
}
```

### 罪证准入

```json
{
  "id": "evt_110",
  "taskId": "verify_xxx",
  "type": "challenge.admitted",
  "timestamp": "2026-07-12T00:01:40.000Z",
  "claimId": "claim_001",
  "payload": {
    "entryId": "ind_001",
    "round": 0,
    "challengeText": "损失金额仅来自未署名的二手报道。",
    "challengerSelfScore": 78,
    "jurorScores": [72, 81],
    "jurorAvgScore": 77,
    "challengeValidityScore": 78,
    "citedEvidenceIds": ["ev_003", "ev_006"]
  }
}
```

### 严重性评分更新

```json
{
  "id": "evt_180",
  "taskId": "verify_xxx",
  "type": "severity.model_scored",
  "timestamp": "2026-07-12T00:03:00.000Z",
  "model": {
    "label": "judge_c",
    "role": "severity_assessor"
  },
  "payload": {
    "entryId": "ind_001",
    "severityScore": 84,
    "completedScores": [79, 82, 84],
    "currentAverage": 82
  }
}
```

### Truth Score 就绪

```json
{
  "id": "evt_230",
  "taskId": "verify_xxx",
  "reportId": "20260712T000000Z_xxxxxx",
  "type": "truth_score.ready",
  "timestamp": "2026-07-12T00:04:10.000Z",
  "stage": "final_aggregation",
  "payload": {
    "truthScore": 62,
    "verdict": "uncertain",
    "verificationConfidence": 0.74,
    "agreementLevel": "medium",
    "modelVerdicts": [
      { "model": "judge_a", "finalScore": 65 },
      { "model": "judge_b", "finalScore": 58 },
      { "model": "judge_c", "finalScore": 62 }
    ]
  }
}
```

---

## 10. 现有后端适配要求

为支持实时 Web，后端需要在不破坏现有 CLI 和同步接口的前提下做以下适配。

### 10.1 Orchestrator 事件化

`demo/src/core/orchestrator.js` 当前在各阶段内部直接执行流程。应新增可选事件发布器，例如：

```ts
verify(input, {
  ...options,
  onEvent(event) {}
})
```

各模块在关键状态发生时发布领域事件，而不应由前端解析 stderr 日志推测业务状态。

### 10.2 Stage Monitor 增强

`demo/src/runtime/stageMonitor.js` 已记录阶段开始、成功、失败和超时。V1 应将这些阶段状态同步发布到任务事件流，同时保留现有 `report.runtime.stageSummary`。

### 10.3 领域模块事件

以下模块需要提供细粒度事件：

- `extractClaims`：Claim 逐条提取；
- Evidence Room / Search Provider：搜索与证据新增；
- `runIndependentVerifiers`：模型调用开始和先验结果；
- `runV3ChallengeJuryLoop`：角色轮转、质疑、陪审和准入裁决；
- `assessIndictmentSeverity`：每个模型的严重性评分；
- `runFinalAggregationV3`：每个模型的终审分数；
- 报告和 Anchor：最终产物与审计状态。

### 10.4 任务存储

V1 可先使用内存任务存储加最终报告文件持久化，但需满足：

- 服务运行期间可读取任务快照；
- SSE 断开后可重连并补发事件；
- 任务完成后通过 Report ID 读取持久化报告；
- 服务重启后历史报告仍可查看；
- 服务重启导致运行中任务丢失时，应标记为中断，而不是一直显示运行中。

### 10.5 保留现有接口

以下现有接口继续保留，用于兼容测试和 CLI 周边：

```text
POST /verify
GET  /reports
GET  /reports/:id
GET  /health
```

新 Web 优先使用 `/api/verifications/*` 异步接口。

---

## 11. 前端状态模型

前端至少维护以下状态：

```ts
type VerificationTaskState = {
  taskId: string;
  status: "idle" | "queued" | "running" | "completed" | "failed" | "disconnected";
  currentStage?: string;
  connectionStatus: "connecting" | "connected" | "reconnecting" | "closed";
  inputText: string;
  claims: ClaimViewState[];
  activeClaimId?: string;
  models: ModelSeatState[];
  evidenceById: Record<string, EvidenceViewState>;
  challengeRounds: ChallengeRoundViewState[];
  indictmentEntries: IndictmentEntryViewState[];
  rejectionRecords: ChallengeRejectionViewState[];
  finalAggregation?: FinalAggregationViewState;
  truthScore?: number;
  verificationConfidence?: number;
  verdict?: string;
  warnings: WarningViewState[];
  degradationStatus?: object;
  reliabilityStatus?: object;
  lastEventId?: string;
};
```

状态更新要求：

- 事件处理必须幂等；
- 同一 Evidence ID 或 Entry ID 原位更新；
- 页面刷新后先加载任务快照，再从最后事件 ID 继续订阅；
- 最终报告返回后，以最终报告校正实时状态；
- 实时状态和最终报告冲突时，以最终报告为准，并记录前端 warning。

---

## 12. 视觉与交互原则

### 12.1 视觉叙事

整体采用“公开法庭 + 证据实验室”隐喻，但避免娱乐化和过度戏剧化。核心感觉应是：

- 严谨；
- 透明；
- 实时；
- 可审计；
- 中立；
- 技术可信。

### 12.2 色彩语义

建议统一语义：

- 支持证据：绿色；
- 反驳证据：红色；
- 背景信息：蓝色；
- 未知/不确定：灰色或黄色；
- 当前质疑者：橙红色；
- 陪审/辩护者：蓝紫色；
- 已准入罪证：深红或琥珀色；
- 已驳回质疑：灰色；
- 完成：绿色；
- 降级/警告：黄色；
- 失败：红色。

颜色不能作为唯一信息载体，必须配合文字和图标。

### 12.3 动效

- 新事件、新证据和角色轮转可使用轻量动效；
- 不使用长时间阻塞动画；
- 不伪造模型“逐字思考”；
- 模型未返回时显示状态和耗时，不展示虚构思维链；
- 尊重系统“减少动态效果”设置。

### 12.4 响应式

- 桌面端：三模型横向展示，活动流在右侧；
- 平板：三模型可横向滚动，活动流移至下方；
- 手机：采用纵向卡片，Claim、法庭、证据室、罪证室、结果分区折叠。

---

## 13. 异常、断线与空状态

### 13.1 SSE 断线

- 自动重连；
- 显示“连接中断，正在恢复”；
- 重连时携带最后事件 ID；
- 超过重试上限后提供手动重连；
- 断线不等于任务失败；
- 可通过任务快照补齐状态。

### 13.2 任务失败

展示：

- 失败阶段；
- 用户可理解的错误；
- 已完成部分；
- 是否生成部分报告；
- 重新核验按钮；
- 技术详情折叠区。

### 13.3 无 Claim

若未提取出可核验 Claim：

- 显示“未识别到可外部核验的事实声明”；
- 解释观点、情绪、预测不一定可事实核验；
- Truth Score 不应伪装为确定结论；
- 允许用户修改文本重新提交。

### 13.4 无证据

必须区分：

- 正在检索；
- 检索完成但无结果；
- 检索失败；
- 证据被相关性门控全部拒绝。

### 13.5 模型调用失败

- 对应模型席位显示失败；
- 若发生 fallback，展示 fallback 模型；
- 若流程继续，保持任务运行并显示降级；
- 若关键阶段无法继续，任务转为失败或部分完成。

### 13.6 页面刷新

- URL 中保留 `taskId`；
- 刷新后恢复任务快照；
- 完成任务直接加载最终报告；
- 不要求用户重新提交同一文本。

---

## 14. 非功能需求

### 14.1 性能

- 首屏可交互时间目标：本地环境不超过 2 秒；
- 创建任务后 1 秒内显示任务已创建；
- 后端产生事件后，前端目标 500ms 内展示；
- 活动流达到 1,000 条事件时仍可流畅滚动，必要时使用虚拟列表；
- 大量证据和事件不得导致整页频繁重渲染。

### 14.2 可靠性

- SSE 自动重连；
- 事件幂等；
- 最终报告与实时状态校正；
- 单个证据卡片渲染失败不能导致页面崩溃；
- 历史报告中的未知字段应被忽略，保证向后兼容。

### 14.3 安全

- 用户输入按不可信内容处理；
- 所有模型文本、证据摘要和外部标题必须安全转义；
- 禁止直接执行或渲染外部 HTML；
- 外部链接使用安全属性并明确跳转；
- API 不返回密钥、完整系统 Prompt、Authorization Header 或本地 Secret DB 内容；
- 后端限制输入大小、任务并发和接口频率；
- Report ID、Task ID 必须校验，防止路径遍历；
- 前端不得通过用户输入控制运行模式或开启 mock，除非进入明确的开发模式。

### 14.4 可访问性

- 键盘可完成输入、提交、Claim 切换和证据查看；
- 关键按钮有可读标签；
- 分数和状态不只依赖颜色；
- 动态事件区域使用适度的 ARIA live 策略，避免屏幕阅读器被高频事件淹没；
- 文本对比度满足常见可访问性要求。

### 14.5 可观测性

前后端至少记录：

- Task ID、Report ID；
- SSE 连接和重连次数；
- 每阶段耗时；
- 模型调用数、失败数、fallback 数；
- 检索数、失败数、证据新增数；
- 前端未处理事件类型；
- 最终报告加载失败。

---

## 15. 数据与文案约束

### 15.1 不展示模型私有思维链

前端可以展示后端已结构化输出的：

- Atomic reason；
- 证据引用；
- 分数；
- Verdict；
- Challenge；
- Jury reason；
- Summary。

不得要求或展示模型隐藏思维链、内部完整推理草稿或未经整理的系统 Prompt。

### 15.2 不夸大真实性结论

页面避免使用“系统已证明绝对真实/绝对虚假”。推荐使用：

- 证据高度支持；
- 大部分证据支持；
- 证据混合或不足；
- 大部分证据反驳；
- 证据高度反驳。

### 15.3 降级透明

任何 Mock、同模型多身份、搜索失败或 Request ID 缺失都必须在用户可见区域披露。

---

## 16. 验收标准

## 16.1 P0 功能验收

### 输入与任务

- [ ] 打开 Web 后可输入文本；
- [ ] 空文本不可提交；
- [ ] 点击开始后创建异步任务并立即进入运行页；
- [ ] 核验过程中页面不需要刷新；
- [ ] 刷新页面后可通过 Task ID 恢复任务。

### 实时过程

- [ ] 可实时看到当前阶段；
- [ ] Claim 提取后立即显示 Claim 列表；
- [ ] 可看到三个模型席位和真实模型信息；
- [ ] 可明确看到当前谁是质疑者；
- [ ] 可明确看到另外两个模型谁在陪审/辩护；
- [ ] 角色轮转时页面同步更新；
- [ ] 模型调用失败或 fallback 可见。

### 证据室

- [ ] 新证据实时加入证据室；
- [ ] 证据显示标题、URL、摘要、关系、质量和对应 Claim；
- [ ] 支持证据和反驳证据可区分；
- [ ] 检索失败不被展示成无证据；
- [ ] 可查看证据被哪些模型或罪证引用。

### 质疑与罪证室

- [ ] 候选质疑提出后实时显示；
- [ ] 质疑者自评分实时显示；
- [ ] 两位陪审意见和分数分别显示；
- [ ] 准入、陪审驳回、自我否决和重复驳回均可见；
- [ ] 已准入罪证实时进入罪证室；
- [ ] 罪证显示质疑分；
- [ ] 严重性阶段实时显示三个模型的严重分；
- [ ] 罪证最终显示平均严重分、分歧等级和风险影响分；
- [ ] Claim 饱和或硬上限停止状态可见。

### 最终结果

- [ ] 核验完成后展示 Truth Score；
- [ ] 展示 Verdict；
- [ ] 展示 Verification Confidence；
- [ ] 展示三模型终审原始分数和理由；
- [ ] 展示终审一致性等级；
- [ ] 展示 Why not higher / Why not lower；
- [ ] 展示 Claim 级分解；
- [ ] 展示运行模式和可靠性限制；
- [ ] 可打开最终完整报告。

## 16.2 P0 技术验收

- [ ] SSE 断线后可自动重连；
- [ ] 重连不会重复插入事件、证据或罪证；
- [ ] 最终报告可校正实时状态；
- [ ] 现有 CLI 和 `POST /verify` 不受破坏；
- [ ] 不向前端泄露 API Key 或模型密钥；
- [ ] 用户输入和外部内容安全转义；
- [ ] `mock` 或同模型模拟身份在页面明确标注。

## 16.3 演示验收脚本

1. 打开 Web；
2. 输入一段包含 2–3 个事实声明的文本；
3. 点击开始核验；
4. 看到 Claim 被逐条提取；
5. 看到证据室不断新增来源；
6. 看到三个模型的角色变化；
7. 看到 Model A 发起质疑，Model B/C 分别陪审；
8. 看到质疑被准入或驳回；
9. 看到罪证室中的质疑分；
10. 进入严重性阶段，看到三模型严重分实时返回；
11. 看到终审三模型各自给分；
12. 看到最终 Truth Score、Verification Confidence 和解释；
13. 打开完整报告和审计信息。

---

## 17. 开发优先级

### P0：第一版必须完成

- Web 输入页；
- 异步任务 API；
- SSE 事件流；
- 阶段时间线；
- Claim 导航；
- 三模型席位和角色轮转；
- 实时证据室；
- 实时质疑/陪审舞台；
- 罪证室与驳回记录；
- 质疑分、严重分；
- Truth Score 与终审结果；
- 降级披露；
- 最终报告入口。

### P1：V1 稳定后补充

- 历史报告筛选；
- 更完整的 Claim 级语义账本可视化；
- 证据关系图；
- 模型调用 Trace 详情；
- 报告分享链接；
- 任务取消；
- 更完整移动端体验；
- Demo 自动播放模式。

### P2：后续版本

- URL 专用输入；
- 图片/OCR；
- 钱包与真实链上交互；
- 人工复核与申诉；
- 浏览器插件和社区 Bot；
- 多语言；
- 用户账号与核验项目管理。

---

## 18. 建议开发拆分

### 里程碑 1：任务与实时基础

- 新增异步任务管理；
- Orchestrator 支持 `onEvent`；
- Stage Monitor 发布事件；
- SSE 接口；
- 前端输入、任务状态和阶段时间线。

### 里程碑 2：证据室与模型法庭

- Claim 实时事件；
- 搜索与 Evidence 事件；
- 三模型席位；
- 角色轮转；
- 模型调用状态；
- 实时活动流。

### 里程碑 3：罪证室与评分

- Challenge/Jury 事件；
- 准入和驳回记录；
- 罪证室；
- 质疑分；
- 严重分；
- 风险影响分；
- 收敛状态。

### 里程碑 4：终审、报告与稳定性

- 三模型终审；
- Truth Score；
- Verification Confidence；
- 降级披露；
- 报告详情；
- SSE 重连、刷新恢复和异常处理；
- 完整验收。

---

## 19. 最终交付定义

Web V1 完成后，用户可以在浏览器中输入一段文本，并实时观看 Gonka Truth Agent 完成一次可追溯的多模型对抗核验：证据进入证据室，三个模型轮流质疑和陪审，候选质疑经过准入或驳回后形成罪证室，每条罪证获得独立的质疑分和严重分，最后由三个模型终审并生成 Truth Score、Verification Confidence、Verdict 和完整审计报告。

该版本必须让“证据优先、多模型交叉、不确定性可见、过程透明、结果可审计”成为用户可直接感知的界面能力，而不是仅存在于后端报告中的技术字段。
