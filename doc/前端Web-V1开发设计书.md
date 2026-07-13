# Gonka Truth Agent 前端 Web V1 开发设计书

> 版本：V1.0  
> 状态：待实施  
> 依据：`前端Web-V1需求文档.md`、`V3-设计书.md`、现有 `demo/` 实现  
> 项目目录：`/home/lrt-asus/project/code/go-for-truth`  
> 实现目录：`demo/`

---

## 1. 设计目标

本设计用于指导 Web V1 开发，重点解决三件事：

1. 把现有同步核验改造成后台异步任务；
2. 把核验内部过程转成 SSE 实时事件；
3. 用简单、可替换的 Web UI 展示 Claim、三模型角色、证据室、罪证室、严重分、质疑分和 Truth Score。

V1 不追求精美视觉，不引入复杂前端工程体系。重点是流程真实、事件完整、状态可恢复、结果与最终报告一致。

---

## 2. 设计原则

### 2.1 保持核验内核不变

现有 CLI、同步 API、报告结构和 Truth Score 逻辑继续保留。Web 只新增：

- 任务层；
- 事件层；
- SSE API；
- 静态前端。

不为前端重新实现核验逻辑，不在浏览器计算权威分数。

### 2.2 事件来自业务模块

前端不能解析 stderr 日志猜测状态。Claim、证据、质疑、陪审、严重性和终审事件必须由对应业务模块主动发布。

### 2.3 最终报告是权威结果

实时事件用于过程展示；任务完成后，最终 JSON Report 是权威数据源。前端必须用最终报告校正实时状态。

### 2.4 降级必须可见

`mock`、`model_routing_debug`、同模型多身份、检索失败、模型失败、Request ID 缺失等信息必须进入实时事件和最终页面。

### 2.5 UI 简单可替换

V1 使用原生 HTML、CSS、JavaScript ES Modules：

- 无 React/Vue；
- 无打包器；
- 无组件库；
- 无图表库；
- 无复杂动画；
- 不新增运行依赖。

后续 UI 大改时，可保留任务 API、SSE 协议和状态模型，直接替换前端实现。

---

## 3. 技术选型

| 层 | 方案 | 原因 |
| --- | --- | --- |
| HTTP 服务 | 现有 Node `node:http` | 已存在，避免引入框架 |
| 异步任务 | 进程内 Task Manager + 队列 | V1 单机 Demo 足够 |
| 实时通信 | SSE | 服务端单向推送，原生支持重连 |
| 运行中存储 | 内存 Map | 实现小，后续可换 Redis/DB |
| 最终持久化 | 现有 `reports/` 文件 | 复用已有报告系统 |
| 前端 | 原生 HTML/CSS/JS ES Modules | 零依赖、易删改 |
| 页面路由 | History API + query 参数 | 不引入路由库 |
| 测试 | Node Test Runner | 复用现有测试体系 |

---

## 4. 总体架构

```mermaid
flowchart LR
    B[Browser] -->|POST /api/verifications| S[HTTP Server]
    B -->|SSE /events| S
    B -->|GET snapshot/report| S

    S --> TM[Verification Task Manager]
    TM --> Q[Task Queue]
    Q --> VS[Verification Service]
    VS --> O[Existing Orchestrator]

    O --> ES[Event Sink]
    ES --> TS[Task Store]
    TS --> SSE[SSE Subscribers]

    O --> R[Existing Report Writers]
    R --> FS[reports/*.json/md/html]
    FS --> S
```

### 4.1 请求链路

```text
用户提交文本
→ Server 创建 task
→ Task Manager 入队
→ 后台调用 verify(..., { onEvent })
→ Orchestrator 和业务模块持续 emit
→ Task Store 保存事件并更新快照
→ SSE 将事件推送给浏览器
→ verify 完成并生成报告
→ Task 绑定 reportId
→ 前端获取最终报告并校正状态
```

---

## 5. 目录与文件设计

建议新增以下文件：

```text
demo/
├── public/
│   ├── index.html
│   ├── styles.css
│   └── js/
│       ├── app.js
│       ├── api.js
│       ├── state.js
│       ├── reducer.js
│       ├── render.js
│       └── format.js
├── src/
│   ├── web/
│   │   ├── eventSink.js
│   │   ├── eventTypes.js
│   │   ├── taskStore.js
│   │   ├── taskManager.js
│   │   ├── taskReducer.js
│   │   ├── verificationService.js
│   │   ├── sse.js
│   │   └── staticFiles.js
│   └── server.js
└── tests/
    ├── webEventSink.test.js
    ├── webTaskStore.test.js
    ├── webTaskManager.test.js
    ├── webApi.test.js
    └── webReducer.test.js
```

### 5.1 文件职责

#### 后端

| 文件 | 职责 |
| --- | --- |
| `eventTypes.js` | 事件名常量、公共字段和白名单 |
| `eventSink.js` | 生成、清洗、排序并发布事件 |
| `taskStore.js` | 保存任务、事件、快照、报告引用和订阅者 |
| `taskReducer.js` | 将事件归并为服务端任务快照 |
| `taskManager.js` | 队列、并发限制、任务生命周期 |
| `verificationService.js` | 调用现有 `verify` 并桥接事件 |
| `sse.js` | SSE Header、补发、心跳、断开清理 |
| `staticFiles.js` | 安全提供 `public/` 静态文件 |

#### 前端

| 文件 | 职责 |
| --- | --- |
| `app.js` | 页面启动、表单、任务恢复、SSE 生命周期 |
| `api.js` | HTTP 和 EventSource 封装 |
| `state.js` | 初始状态和状态访问方法 |
| `reducer.js` | 将 SSE 事件归并为前端状态 |
| `render.js` | 简单 DOM 渲染 |
| `format.js` | 分数、时间、状态和文本格式化 |

文件可在实施时合并，但业务状态归并与 DOM 渲染应保持分离，便于测试和后续替换 UI。

---

## 6. 后端任务系统设计

## 6.1 Task 数据结构

```ts
type VerificationTask = {
  id: string;
  status: "queued" | "running" | "completed" | "failed" | "interrupted";
  input: {
    text: string;
    budgetMode?: "fast" | "normal" | "strict";
  };
  createdAt: string;
  startedAt?: string;
  updatedAt: string;
  completedAt?: string;
  currentStage?: string;
  reportId?: string;
  reportPaths?: {
    json: string;
    markdown: string;
    html: string;
  };
  error?: {
    code: string;
    message: string;
    stage?: string;
  };
  progress: {
    claimsTotal: number;
    claimsCompleted: number;
    evidenceCount: number;
    indictmentCount: number;
    rejectionCount: number;
    modelCallCount: number;
  };
  snapshot: VerificationSnapshot;
  events: VerificationEvent[];
  nextEventSequence: number;
};
```

### 6.2 Task ID

格式：

```text
verify_<timestamp-base36>_<random>
```

校验正则：

```regex
^verify_[a-z0-9_-]{8,64}$
```

Task ID 不能直接用于文件路径。

### 6.3 生命周期

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> running
    running --> completed
    running --> failed
    queued --> failed
    running --> interrupted: service restart
```

V1 不实现用户取消。

### 6.4 并发和队列

真实模型链路耗时长、成本高。默认配置：

```text
GTA_WEB_MAX_CONCURRENT_TASKS=1
GTA_WEB_MAX_QUEUED_TASKS=10
GTA_WEB_TASK_TTL_MS=21600000
GTA_WEB_MAX_EVENTS_PER_TASK=3000
```

规则：

- 运行任务达到上限时，新任务进入 `queued`；
- 队列满时返回 `429 queue_full`；
- 完成或失败任务超过 TTL 后从内存移除；
- 最终报告文件不删除；
- 单任务事件超过上限时，只丢弃最早的非关键活动事件，保留任务、阶段、最终结果和错误事件。

### 6.5 重启处理

V1 运行中任务只在内存保存。服务重启后：

- 运行任务无法继续；
- 历史报告仍由 `reports/` 提供；
- 浏览器查询不存在的运行 Task 时返回 `404 task_not_found`；
- 页面提示“任务可能因服务重启中断”；
- 不伪装为仍在执行。

后续版本可将 Task Store 替换为 SQLite/Redis。

---

## 7. 事件系统设计

## 7.1 Event Sink

Orchestrator 接收可选 `onEvent`：

```ts
await verify(commandInput, {
  cwd,
  onEvent: async (event) => {},
});
```

内部统一构建 Event Sink：

```ts
const eventSink = createEventSink({
  taskId: options.taskId,
  onEvent: options.onEvent,
});

await eventSink.emit({
  type: "stage.started",
  stage: "extract_claims",
  payload: { maxClaims: 4 },
});
```

无 `onEvent` 时使用 No-op Sink，保证 CLI 和现有同步 API 行为不变。

## 7.2 事件结构

```ts
type VerificationEvent = {
  id: string;
  sequence: number;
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

事件 ID 使用任务内序号：

```text
evt_000001
evt_000002
```

优点：

- 顺序明确；
- 易于断线补发；
- 前端容易去重；
- 不依赖系统时间排序。

## 7.3 事件安全清洗

`eventSink.js` 发布前执行：

- 删除 `apiKey`、`authorization`、`secret`、`password`；
- 不发送完整 Prompt；
- 不发送模型 Secret DB 路径；
- 字符串字段设置合理长度上限；
- Error 只发送 code、message、stage；
- 事件对象深拷贝，防止后续业务修改历史事件。

## 7.4 必需事件

### 任务与阶段

```text
task.created
task.started
task.completed
task.failed
task.warning
stage.started
stage.completed
stage.failed
stage.timeout
```

### Claim

```text
claim.extracted
claim.started
claim.completed
claim.failed
claim.converged
claim.hard_cap_reached
```

### 证据

```text
search.started
search.completed
search.failed
evidence.added
evidence.updated
evidence.rejected
```

### 模型

```text
model.role_assigned
model.call_started
model.call_completed
model.call_failed
model.output
```

### 质疑与陪审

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

### 严重性与终审

```text
severity.started
severity.model_scored
severity.completed
final_aggregation.started
final_aggregation.model_scored
final_aggregation.completed
truth_score.ready
```

### 审计和报告

```text
audit.anchor_started
audit.anchor_completed
report.ready
```

## 7.5 关键事件载荷

### `claim.extracted`

```ts
{
  claim: {
    id: string;
    text: string;
    category?: string;
    importance?: string;
    hash?: string;
  };
  index: number;
  total: number;
}
```

### `evidence.added`

发送最终 Evidence Room 中的安全字段：

```ts
{
  evidence: {
    id: string;
    claimId: string;
    title: string;
    url: string;
    domain: string;
    snippet: string;
    relation: string;
    sourceType: string;
    qualityScore?: number;
    relevanceScore?: number;
    queryId?: string;
    retrievedAt?: string;
    hash?: string;
  }
}
```

### `model.call_completed`

```ts
{
  durationMs?: number;
  requestId?: string;
  responseId?: string;
  shardId?: string;
  fallback: boolean;
  fallbackReason?: string;
  score?: number;
  verdict?: string;
  reason?: string;
}
```

### `challenge.proposed`

```ts
{
  round: number;
  challengeText: string;
  challengerSelfScore: number;
  citedEvidenceIds: string[];
}
```

### `jury.verdict`

```ts
{
  round: number;
  jurorIndex: number;
  confidenceScore: number;
  reasonClaim: string;
  isDuplicate: boolean;
  duplicateOfEntryId?: string;
  citedEvidenceIds: string[];
  requestId?: string;
}
```

### `challenge.admitted`

```ts
{
  entry: {
    id: string;
    claimId: string;
    round: number;
    challengerModel: string;
    challengeText: string;
    challengerSelfScore: number;
    jurorScores: number[];
    jurorAvgScore: number;
    challengeValidityScore: number;
    citedEvidenceIds: string[];
    admittedAt: string;
    hash: string;
  }
}
```

运行中 `challengeValidityScore` 按现有口径计算：

```text
round((challengerSelfScore + jurorAvgScore) / 2)
```

最终报告仍以 `assessIndictmentSeverity` 写入的值为准。

### `severity.model_scored`

```ts
{
  entryId: string;
  modelScore: number;
  completedScores: number[];
  currentAverage: number;
  complete: boolean;
}
```

### `truth_score.ready`

```ts
{
  truthScore: number;
  verdict: string;
  verificationConfidence: number;
  agreementLevel: string;
  modelVerdicts: Array<{
    model: string;
    finalScore: number;
    summaryReasonClaim: string;
    metaVerdictId?: string;
  }>;
}
```

---

## 8. 现有模块改造设计

改造遵循“可选回调、默认无行为”，避免影响现有调用方。

## 8.1 `stageMonitor.js`

新增参数：

```ts
createStageMonitor({
  budget,
  logLevel,
  warnings,
  eventSink,
})
```

`runStage` 中发布：

```text
进入 → stage.started
成功 → stage.completed
超时 → stage.timeout
异常 → stage.failed
```

阶段事件继续保留原 `events` 数组和 stderr 日志。

## 8.2 `orchestrator.js`

新增：

- 创建或接收 Event Sink；
- 发布任务级事件；
- 向下游模块传递 `eventSink`；
- Claim 提取完成后逐条发布 `claim.extracted`；
- Claim 循环前后发布 `claim.started`、`claim.completed`、`claim.failed`；
- 最终聚合后发布 `truth_score.ready`；
- Anchor 和报告完成后发布对应事件。

成功返回结构不变：

```ts
{ report, paths }
```

## 8.3 `extractClaims.js`

V1 不要求模型流式输出 Claim。模型完整返回后：

- Orchestrator 立即逐条发布 `claim.extracted`；
- 前端效果为 Claim 列表一次快速展开；
- 后续若模型支持结构化流式输出，再升级成真正逐条生成。

## 8.4 `evidenceRoom.js`

函数增加可选 `eventSink`：

```ts
buildEvidenceRoom(..., options = { eventSink })
appendEvidenceFromQueries(..., options = { eventSink })
```

每条 Query：

1. 发布 `search.started`；
2. Search Provider 返回后发布 `search.completed` 或 `search.failed`；
3. 本轮 Evidence Room 构建完成后，与旧 Evidence ID/URL 集合比较；
4. 对新增证据发布 `evidence.added`；
5. 对被相关性门控拒绝的数量发布 `evidence.rejected` 摘要。

V1 不在搜索结果尚未经过关系、质量和去重处理前发送临时证据，避免前端展示后又删除或 ID 改变。

## 8.5 模型调用事件

模型调用事件分两层：

### 通用调用层

在 Model Provider 外增加轻量包装器：

```ts
const modelProvider = instrumentModelProvider(rawModelProvider, eventSink);
```

包装 `completeJson`：

- 调用前发布 `model.call_started`；
- 成功后根据 trace 发布 `model.call_completed`；
- 异常时发布 `model.call_failed` 并重新抛出；
- 不修改 Provider 返回值。

通用层负责真实调用状态、模型名、Request ID、fallback 和耗时。

### 业务角色层

Verifier、V3 Protocol、Severity、Final Aggregation 负责发布 `model.role_assigned` 和结构化 `model.output`。

这样避免每个业务模块重复实现调用追踪，同时保留角色语义。

## 8.6 `independentVerify.js`

修改为：

- 调用前分别给 `verifier_a`、`verifier_b` 发布角色；
- 每个结果返回后发布结构化 `model.output`；
- 保留当前并行执行方式；
- 两个结果事件到达顺序以实际完成顺序为准。

## 8.7 `adversarialProtocol.js`

这是实时法庭展示的核心模块。

每轮事件顺序：

```text
model.role_assigned(challenger)
model.role_assigned(juror 1)
model.role_assigned(juror 2)
challenge.started
challenge.proposed

若自查失败：
  challenge.self_vetoed
否则：
  jury.started
  jury.verdict(juror 1)
  jury.verdict(juror 2)
  challenge.admitted
  或 challenge.jury_rejected
  或 challenge.duplicate_rejected
```

收敛时：

- `saturationReached=true` → `claim.converged`；
- `stoppedByHardCap=true` → `claim.hard_cap_reached`。

Juror 当前为顺序执行。V1 保持现状，事件会依次到达。后续可改并行，但不影响协议。

## 8.8 `metaVerdict.js`

增加可选 `eventSink` 和上下文字段：

```ts
runMetaVerdict({
  ...,
  eventSink,
  eventContext: { claimId, round, entryId },
})
```

职责：

- 模型调用由 instrumented provider 发布通用事件；
- Meta-Verdict 完成后发布 `model.output`；
- 自主检索继续调用带事件的 Evidence Room append 方法；
- 不发送 `rawOutput` 全量内容，只发送允许展示的结构化字段。

## 8.9 `severity.js`

每个 Entry：

1. 发布 `severity.started`；
2. 每个模型评分完成后发布 `severity.model_scored`；
3. 三个模型完成后计算现有字段；
4. 发布 `severity.completed`。

没有罪证时：

- Stage 正常完成；
- 发布汇总事件，`entryCount=0`；
- 前端显示“无准入罪证，无需严重性评估”。

## 8.10 `finalAggregation.js`

发布：

```text
final_aggregation.started
final_aggregation.model_scored × participant count
final_aggregation.completed
```

Orchestrator 应在 Reliability Gate 应用后发布 `truth_score.ready`，确保事件中的 Truth Score、Verification Confidence 和最终 Report 一致。

## 8.11 Anchor 与报告

Orchestrator 发布：

```text
audit.anchor_started
audit.anchor_completed
report.ready
```

`report.ready` 包含：

- Report ID；
- JSON/Markdown/HTML URL；
- Report Hash；
- Anchor 状态。

不要把本地绝对路径暴露给浏览器。

---

## 9. Task Store 与服务端快照

## 9.1 存储接口

```ts
class TaskStore {
  create(input): VerificationTask;
  get(taskId): VerificationTask | undefined;
  appendEvent(taskId, event): VerificationEvent;
  subscribe(taskId, listener): () => void;
  markRunning(taskId): void;
  markCompleted(taskId, result): void;
  markFailed(taskId, error): void;
  listRecent(limit): VerificationTask[];
  cleanup(now): void;
}
```

## 9.2 服务端 Reducer

每次 `appendEvent`：

```text
保存事件
→ taskReducer(snapshot, event)
→ 更新 currentStage/progress/snapshot
→ 通知 SSE subscribers
```

服务端快照只保留前端恢复需要的数据：

- Claims；
- Model Seats；
- Evidence；
- Challenge Rounds；
- Indictment Entries；
- Rejections；
- Final Aggregation；
- Warnings；
- Progress。

不复制完整最终报告，避免内存膨胀。

## 9.3 事件补发

订阅时读取：

- Header `Last-Event-ID`；
- 或 Query `after=evt_000123`。

服务端先发送缺失事件，再注册实时 listener。

若请求的事件已因上限被清理：

- 先发送 `task.snapshot` 事件；
- 再发送当前可用的新事件；
- 前端用快照覆盖本地运行状态。

---

## 10. HTTP API 设计

## 10.1 静态页面

```text
GET /                  → public/index.html
GET /styles.css        → public/styles.css
GET /js/*.js           → public/js/*.js
```

未知前端路径不做复杂 SPA fallback。V1 使用：

```text
/?task=verify_xxx
/?report=report_id
```

## 10.2 创建任务

```http
POST /api/verifications
```

请求：

```json
{
  "text": "待核验文本"
}
```

可选：

```json
{
  "text": "待核验文本",
  "budgetMode": "fast"
}
```

约束：

- `text` trim 后 10–10,000 字符；
- `budgetMode` 仅允许 `fast|normal|strict`；
- 普通 Web API 不接受 `mock`、`piModels`、`modelRouting`；
- 运行模式由服务端环境决定；
- 开发调试如需 mock，使用单独环境变量启动服务，不由用户请求切换。

响应 `202 Accepted`：

```json
{
  "taskId": "verify_xxx",
  "status": "queued",
  "createdAt": "...",
  "eventsUrl": "/api/verifications/verify_xxx/events",
  "snapshotUrl": "/api/verifications/verify_xxx",
  "reportUrl": "/api/verifications/verify_xxx/report"
}
```

## 10.3 任务快照

```http
GET /api/verifications/:taskId
```

响应：

```json
{
  "taskId": "verify_xxx",
  "status": "running",
  "currentStage": "v3_challenge_jury",
  "createdAt": "...",
  "startedAt": "...",
  "updatedAt": "...",
  "reportId": null,
  "progress": {},
  "snapshot": {},
  "lastEventId": "evt_000123"
}
```

不返回完整历史事件；历史事件通过 SSE 补发。

## 10.4 SSE

```http
GET /api/verifications/:taskId/events
Accept: text/event-stream
```

Headers：

```text
Content-Type: text/event-stream; charset=utf-8
Cache-Control: no-cache, no-transform
Connection: keep-alive
X-Accel-Buffering: no
```

事件格式：

```text
id: evt_000123
event: challenge.admitted
data: {"id":"evt_000123",...}

```

心跳：每 15 秒发送：

```text
: heartbeat

```

完成或失败后：

- 发送最终事件；
- 延迟短时间关闭连接；
- 浏览器不再重连已终态任务。

## 10.5 最终报告

```http
GET /api/verifications/:taskId/report
```

状态：

- `200`：返回最终 Report JSON；
- `409 report_not_ready`：任务未完成；
- `404 task_not_found`：任务不存在；
- 若任务内存已清理但有 Report ID，前端应直接使用 `/reports/:id`。

## 10.6 历史报告

复用：

```text
GET /reports
GET /reports/:id
GET /reports/:id?format=html
GET /reports/:id?format=md
```

增强 `/reports` 的摘要字段：

- 输入文本摘要；
- Verification Confidence；
- Reliability Level；
- Evidence Count；
- Indictment Count。

保持旧字段兼容。

## 10.7 Health

现有 `/health` 增加：

```json
{
  "web": {
    "enabled": true,
    "maxConcurrentTasks": 1,
    "runningTasks": 0,
    "queuedTasks": 0
  }
}
```

不返回密钥和敏感配置。

---

## 11. Server 路由改造

`server.js` 当前集中处理全部路由。V1 可继续使用单文件入口，但把实现委托给模块：

```ts
async function routeRequest(request, response, cwd, services) {
  if (routeStatic(...)) return;
  if (routeVerificationApi(...)) return;
  if (routeExistingApi(...)) return;
  return notFound(...);
}
```

`createApp` 初始化一次共享服务：

```ts
export function createApp(options = {}) {
  const taskStore = options.taskStore || createTaskStore();
  const taskManager = options.taskManager || createTaskManager({ taskStore, cwd });

  return createServer((req, res) => routeRequest(req, res, cwd, {
    taskStore,
    taskManager,
  }));
}
```

测试可注入 fake task manager，不必执行真实模型链路。

---

## 12. 前端设计

## 12.1 页面策略

V1 使用单页工作台，分区显示：

```text
Header
Input
Task Summary
Claims
Model Seats
Current Challenge/Jury
Indictment Room
Evidence Room
Activity Log
Final Result
Recent Reports
```

不开发复杂多页导航。历史报告放在页面底部简单列表，点击后加载报告或打开现有 HTML Report。

## 12.2 简朴 UI 规范

- 白色/浅灰背景；
- 系统默认 sans-serif 字体；
- 1px 边框；
- 小圆角；
- 少量状态色；
- 无插画；
- 无图表；
- 无渐变；
- 无复杂阴影；
- 无大面积动画；
- 分数使用普通数字和简单进度条。

V1 主要验证信息结构和实时链路，后续可整体替换 CSS 和 Render 层。

## 12.3 DOM 结构

```html
<body>
  <header id="app-header"></header>
  <main>
    <section id="input-panel"></section>
    <section id="warning-panel"></section>
    <section id="task-summary"></section>
    <nav id="claim-tabs"></nav>
    <section id="model-seats"></section>
    <section id="challenge-panel"></section>
    <section id="indictment-room"></section>
    <section id="evidence-room"></section>
    <section id="activity-log"></section>
    <section id="final-result"></section>
    <section id="recent-reports"></section>
  </main>
</body>
```

## 12.4 前端状态

```ts
type AppState = {
  health: object | null;
  task: {
    id?: string;
    status: string;
    currentStage?: string;
    createdAt?: string;
    startedAt?: string;
    completedAt?: string;
  };
  connectionStatus: "idle" | "connecting" | "connected" | "reconnecting" | "closed";
  activeClaimId: string | "all";
  claims: Map<string, ClaimState>;
  models: Map<string, ModelSeatState>;
  evidences: Map<string, EvidenceState>;
  challengeRounds: Map<string, ChallengeRoundState>;
  indictments: Map<string, IndictmentState>;
  rejections: RejectionState[];
  activities: VerificationEvent[];
  finalResult?: object;
  warnings: object[];
  degradationStatus?: object;
  reliabilityStatus?: object;
  report?: object;
  lastEventId?: string;
};
```

Map 仅用于运行时；如需 Local Storage，只保存 Task ID、Report ID 和 Last Event ID，不保存完整核验内容。

## 12.5 Reducer

```ts
function reduceEvent(state, event) {
  if (state.lastEventId && event.sequence <= lastSequence(state.lastEventId)) return state;

  switch (event.type) {
    case "claim.extracted":
    case "evidence.added":
    case "model.role_assigned":
    case "challenge.proposed":
    case "jury.verdict":
    case "challenge.admitted":
    case "severity.model_scored":
    case "truth_score.ready":
      // 更新对应实体
      break;
  }

  state.lastEventId = event.id;
  return state;
}
```

要求：

- 同 ID 实体原位更新；
- 同事件重复到达不重复插入；
- 未识别事件加入 Activity Log，但不抛异常；
- Reducer 不操作 DOM，便于 Node 单元测试。

## 12.6 渲染策略

V1 不引入虚拟 DOM。每次事件后只调用相关区域渲染：

```ts
renderers = {
  "claim.extracted": [renderClaimTabs, renderTaskSummary],
  "evidence.added": [renderEvidenceRoom, renderTaskSummary],
  "model.role_assigned": [renderModelSeats],
  "challenge.proposed": [renderChallengePanel],
  "jury.verdict": [renderChallengePanel],
  "challenge.admitted": [renderChallengePanel, renderIndictmentRoom],
  "severity.model_scored": [renderIndictmentRoom],
  "truth_score.ready": [renderFinalResult],
};
```

Activity Log 可限制 DOM 中最近 300 条，完整事件仍由后端保存。

## 12.7 三模型席位

固定三张简单卡片。字段：

- Label；
- Model ID；
- 当前角色；
- 当前状态；
- 当前 Claim；
- 最近分数；
- Request ID；
- 独立性标识。

角色色仅通过左边框和文字标签区分。

## 12.8 当前质疑区

每个 Claim 只突出显示最新一轮：

```text
质疑者
候选质疑
自评分

陪审 1：分数 / 理由 / 重复判断
陪审 2：分数 / 理由 / 重复判断

结果：准入 / 自我否决 / 陪审驳回 / 重复
```

历史轮次放在 Activity Log 和罪证/驳回列表，不开发复杂轮次时间轴。

## 12.9 证据室

使用简单表格或纵向卡片。V1 默认卡片，避免窄屏表格问题。

过滤仅保留：

- 当前 Claim / 全部；
- Relation；
- 文本搜索。

来源等级、引用模型等高级筛选推迟到 P1。

## 12.10 罪证室

已准入和已驳回分两个 `<details>` 区域：

- 已准入默认展开；
- 已驳回默认折叠；
- 每条罪证显示质疑分、严重分、风险影响分；
- 严重分未完成时显示“评估中”，不显示 0。

## 12.11 最终结果

简单布局：

```text
Truth Score: 62
Verdict: uncertain
Verification Confidence: 74%
Agreement: medium

三模型终审：
A 65 | 原因
B 58 | 原因
C 62 | 原因

Why not higher
Why not lower

查看 JSON | Markdown | HTML
```

不做仪表盘和复杂图形。

## 12.12 安全渲染

- 所有动态文本用 `textContent`；
- 不使用 `innerHTML` 渲染模型或证据内容；
- 外部 URL 经 `new URL()` 校验，只允许 `http:`、`https:`；
- 外链使用 `target="_blank" rel="noopener noreferrer"`；
- Hash、Request ID 以纯文本展示。

---

## 13. 前端启动与恢复流程

## 13.1 页面启动

```text
DOMContentLoaded
→ GET /health
→ 读取 URL task/report 参数
→ 若 task：GET snapshot + 建立 SSE
→ 若 report：GET final report
→ 否则显示输入页
→ GET /reports 加载最近报告
```

## 13.2 创建任务

```text
校验输入
→ 禁用提交按钮
→ POST /api/verifications
→ 更新 URL ?task=<id>
→ 加载初始 snapshot
→ 连接 EventSource
→ 解锁页面实时区域
```

## 13.3 SSE 重连

原生 EventSource 自动重连。额外策略：

- `onerror` 标记 `reconnecting`；
- 每次收到事件保存 `lastEventId`；
- 页面刷新后使用 `?after=<lastEventId>`；
- 连续失败后调用 Snapshot API 判断任务是否已完成；
- 任务终态后主动关闭 EventSource。

## 13.4 最终校正

收到 `report.ready` 或 `task.completed`：

1. 关闭 SSE；
2. `GET /api/verifications/:taskId/report`；
3. 用 Report 重建 Claims、Evidence、Indictment、Final Result；
4. 保留实时 Activity Log；
5. 显示“结果已与最终报告同步”。

---

## 14. 报告到页面的数据映射

| 页面字段 | Report 路径 |
| --- | --- |
| Truth Score | `truthScore` |
| Verdict | `overallVerdict` |
| Verification Confidence | `finalAggregation.verificationConfidence` |
| Reliability | `reliabilityStatus` |
| Degradation | `degradationStatus` |
| Claims | `claims[].claim` |
| Claim 分数 | `claims[].semanticTruthScore.claimScore` 或 `priorSupportScore` |
| Evidence | `claims[].evidenceRoom.evidences[]` |
| Indictments | `eventIndictmentRoom.entries[]` |
| Rejections | `eventIndictmentRoom.rejections[]` |
| 质疑分 | `challengeValidityScore` |
| 严重分 | `challengeSeverityScore` 或 `severity.avgScore` |
| 风险影响分 | `riskImpactScore` |
| 三模型终审 | `finalAggregation.modelVerdicts[]` |
| 一致性 | `finalAggregation.agreementLevel` |
| Why not higher | `whyNotHigher[]` |
| Why not lower | `whyNotLower[]` |
| Request IDs | `audit.modelTraces[]` 或各结构内 ID |
| Report Hash | `audit.reportHash` |
| Anchor | `audit.onChainAnchor` |

前端不得重新计算最终 Truth Score。

---

## 15. 错误处理

## 15.1 API 错误格式

统一：

```json
{
  "error": "invalid_request",
  "message": "Text must contain 10-10000 characters.",
  "details": {}
}
```

常见错误：

| HTTP | Code | 场景 |
| ---: | --- | --- |
| 400 | `invalid_request` | 输入不合法 |
| 404 | `task_not_found` | Task 不存在 |
| 409 | `report_not_ready` | 最终报告未完成 |
| 429 | `queue_full` | 队列已满 |
| 500 | `internal_error` | 未知错误 |
| 503 | `service_unavailable` | 核验服务不可用 |

## 15.2 任务错误

任务失败时：

- Task Store 保存 error；
- 发布 `task.failed`；
- SSE 发送后关闭；
- 前端保留已收到的 Claim、Evidence 和质疑；
- 显示失败阶段和重新核验按钮。

## 15.3 Partial/Degraded

流程可完成但存在降级时，不标记任务失败：

- 任务状态仍为 `completed`；
- 发布 `task.warning`；
- 最终结果顶部展示 Reliability/Degradation；
- Verification Confidence 按后端结果显示。

---

## 16. 静态文件服务安全

`staticFiles.js`：

- 只允许 `public/` 下文件；
- URL decode 后 `resolve`，确认结果仍在 public 根目录；
- 明确 MIME；
- 不提供目录列表；
- `.js`、`.css` 可短缓存；
- `index.html` 使用 `no-cache`；
- 找不到返回 404；
- 不读取任意用户路径。

MIME 最少支持：

```text
.html → text/html
.css  → text/css
.js   → text/javascript
.svg  → image/svg+xml
```

V1 不需要图片资源。

---

## 17. 测试设计

测试分三层。Mock 只用于单元和本地接口结构测试；最终演示验收必须执行真实链路。

## 17.1 单元测试

### Event Sink

- 事件序号递增；
- ID 稳定；
- 敏感字段被删除；
- 无 listener 时不报错。

### Task Reducer

- Claim 去重；
- Evidence 去重；
- Model 角色更新；
- Jury 两个结果分别保存；
- Indictment 原位更新严重分；
- 重复事件幂等；
- Truth Score 状态更新。

### Task Store

- 创建/查询；
- 订阅/取消订阅；
- 事件补发；
- TTL 清理；
- 最大事件数处理。

### Frontend Reducer

使用 Node 直接 import：

- 各核心事件归并；
- 未知事件不崩溃；
- 最终 Report 校正；
- Last Event ID 去重。

## 17.2 API 集成测试

使用 Fake Verification Runner，不调用真实模型：

- `POST /api/verifications` 返回 202；
- Snapshot 状态流转；
- SSE 返回历史事件和实时事件；
- `Last-Event-ID` 补发；
- 完成后 Report API 可用；
- 队列满返回 429；
- 非法 Task ID 返回 400；
- 静态首页和 JS/CSS 可访问；
- 现有 `/verify` 和 `/reports` 回归通过。

## 17.3 真实链路验收

按项目测试口径，最终验收执行真实：

- Claim Extraction；
- Tavily 检索；
- 真实模型或 Gonka Router；
- V3 质疑陪审；
- 严重性评分；
- 终审；
- 报告生成。

真实链路检查：

- 页面持续收到事件；
- 事件与最终报告一致；
- 三模型身份和降级标识准确；
- Evidence Room 来源真实；
- Truth Score 与 Report 一致；
- 检索或模型失败被明确披露。

禁止用 `mock` 结果冒充真实演示验收。

---

## 18. 开发流程

## 阶段 1：事件基础设施

### 开发内容

- `eventTypes.js`；
- `eventSink.js`；
- Stage Monitor 事件化；
- Orchestrator 接入可选 Event Sink；
- Event Sink 单元测试。

### 完成条件

- CLI 无回归；
- 同步 `/verify` 无回归；
- 一次 Mock 流程能收集完整阶段事件。

## 阶段 2：任务管理与 SSE API

### 开发内容

- Task Store；
- Task Reducer；
- Task Manager/Queue；
- Verification Service；
- 创建任务、快照、SSE、报告接口；
- SSE 心跳和补发；
- API 集成测试。

### 完成条件

- POST 后立即返回 Task ID；
- 后台运行；
- SSE 能收到任务与阶段事件；
- 刷新后能恢复；
- 最终报告可读取。

## 阶段 3：业务细粒度事件

### 开发内容

- Claim 事件；
- Search/Evidence 事件；
- Model Provider instrumentation；
- Verifier 事件；
- Challenge/Jury 事件；
- Severity 事件；
- Final Aggregation 事件；
- Audit/Report 事件。

### 完成条件

- 实时事件足够还原 Evidence Room、三模型角色和 Indictment Room；
- 事件不泄露敏感字段；
- 最终事件数据与 Report 一致。

## 阶段 4：简朴前端

### 开发内容

- 静态文件服务；
- 输入表单；
- Task/SSE 客户端；
- 前端 Reducer；
- Claim、Model Seats、Evidence、Challenge、Indictment、Final Result 渲染；
- 简单历史报告列表；
- 基础响应式 CSS。

### 完成条件

- 浏览器完成需求文档 P0 主流程；
- 无框架和打包步骤；
- UI 可读，不追求视觉精修。

## 阶段 5：恢复、异常与最终校正

### 开发内容

- SSE 断线重连；
- Snapshot 恢复；
- Final Report 校正；
- Error/Degradation 展示；
- 静态资源和输入安全检查；
- 全量测试回归。

### 完成条件

- 刷新、断线、任务失败、无 Claim、无 Evidence 都有明确状态；
- Mock/Debug/Partial 不会被误显示为 Gonka Live。

## 阶段 6：真实链路验收

### 开发内容

- 启动真实服务；
- 提交包含 2–3 个 Claim 的文本；
- 检查 SSE 全过程；
- 对照最终 JSON Report；
- 记录降级和问题。

### 完成条件

满足 `前端Web-V1需求文档.md` 的演示验收脚本。

---

## 19. 推荐实施顺序

```text
1. Event Sink
2. Stage Monitor / Orchestrator 基础事件
3. Task Store + Task Manager
4. Async API + SSE
5. Claim / Evidence 事件
6. Model instrumentation
7. Challenge / Jury 事件
8. Severity / Final 事件
9. 前端 Reducer
10. 简单页面渲染
11. 恢复与最终报告校正
12. 单元/接口测试
13. 真实链路验收
```

该顺序先固定后端事件契约，再开发 UI，避免前端依赖不稳定字段反复返工。

---

## 20. 关键风险与处理

| 风险 | 影响 | 处理 |
| --- | --- | --- |
| Orchestrator 改动过大 | CLI/API 回归 | 所有事件参数可选，默认 No-op |
| 事件与最终报告不一致 | 用户误解 | 最终 Report 权威校正，测试字段映射 |
| Evidence ID 在重建时变化 | 卡片重复 | 事件只发最终 Room Evidence；前端按 Claim ID + Evidence ID/URL 去重 |
| 模型调用耗时长 | 页面像卡住 | 先发 call_started，显示状态和耗时 |
| SSE 代理缓冲 | 事件延迟 | `X-Accel-Buffering: no`，心跳，部署检查 |
| 内存任务丢失 | 刷新无法恢复 | 明确 V1 限制；完成报告文件持久化 |
| 多任务成本失控 | API 费用高 | 默认并发 1、队列上限、输入上限 |
| 同模型模拟三身份 | 共识被误解 | Model Seat 和结果区持续警告 |
| UI 后续重做 | 当前投入浪费 | 原生静态前端，API/Reducer 与 Render 分离 |
| 高频事件导致 DOM 卡顿 | 页面性能下降 | 分区渲染，Activity 限 300 条 |

---

## 21. V1 不做的工程投入

为避免初版浪费：

- 不引入 React/Vue；
- 不配置 Vite/Webpack；
- 不建立 Design System；
- 不开发复杂组件库；
- 不绘制证据图谱；
- 不做 Canvas/SVG 动画；
- 不做模型头像和法庭插画；
- 不做复杂仪表盘；
- 不做高级筛选；
- 不做账户系统；
- 不做数据库迁移；
- 不做分布式任务队列；
- 不做多实例 SSE 协调。

这些能力不影响 V1 核心演示，后续按产品方向重构。

---

## 22. 交付物

开发完成应交付：

1. 可直接由 `npm run serve` 提供的 Web 页面；
2. 异步 Verification Task API；
3. SSE 实时事件接口；
4. Event Sink 与业务事件埋点；
5. 简朴工作台 UI；
6. Claim、Evidence Room、三模型角色、Challenge/Jury、Indictment Room、Severity、Truth Score 展示；
7. 断线恢复和最终报告校正；
8. 单元与 API 集成测试；
9. 一份真实链路验收记录。

---

## 23. 完成定义

满足以下条件视为 Web V1 开发完成：

- 用户打开 `/` 可输入文本；
- 提交后 1 秒内得到 Task ID；
- 核验在后台执行；
- SSE 实时推送阶段和业务事件；
- 页面可明确看到三模型当前谁质疑、谁陪审/辩护；
- Evidence Room 实时更新；
- Challenge 准入和驳回实时展示；
- Indictment Room 展示质疑分、严重分、风险影响分；
- 三模型终审分数分别展示；
- 最终 Truth Score、Verdict、Verification Confidence 与 JSON Report 一致；
- 降级状态清晰可见；
- 页面刷新或 SSE 短暂断开可恢复；
- 现有 CLI、同步 API 和报告功能无回归；
- UI 简单可用，未投入不必要视觉工程。
