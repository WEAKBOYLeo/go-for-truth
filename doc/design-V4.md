# Gonka Truth Agent V4 设计方案

> 文档版本：V4.0  
> 设计依据：[`赛题.md`](./赛题.md)  
> 项目目录：`/home/lrt-asus/project/code/go-for-truth`  
> 实现目录：`demo/`

## 1. 设计目标

V4 只补齐赛题规定的基本要求，不扩展与赛题无关的产品能力。

本版本完成以下闭环：

1. 支持文本片段和普通网页链接输入；
2. 从输入中提取可核验事实；
3. 所有 AI 推理和信息验证模型调用均通过 `gonkarouter.io` 在 Gonka 网络运行；
4. 结合实时互联网检索结果与模型知识完成核验；
5. 输出 0–100% Truth Score 和完整可溯源推理说明；
6. 在 Web 界面展示核验结果，并为每一次 AI 推理展示对应的 Gonka Request ID。

## 2. 范围

### 2.1 本版本包含

- 文本片段输入；
- 普通 HTTP/HTTPS 网页链接输入；
- 网页正文提取；
- Claim 提取；
- 实时互联网证据检索；
- Gonka Router 模型推理；
- Truth Score；
- 证据、理由、模型结论和推理步骤展示；
- Gonka Request ID 采集、保存和可视化；
- JSON、Markdown、HTML 报告。

### 2.2 本版本不包含

- 推文专用解析；
- 图片上传与图片核验；
- OCR、深伪检测、图片反向搜索；
- 链上存证；
- 用户账号和权限；
- 钱包连接；
- 浏览器插件或 Bot；
- 强制接入两个不同模型。

赛题只“鼓励”至少两款不同模型，因此 V4 保留现有多模型能力，但不把它作为基本验收阻塞项。

## 3. 当前实现基础

现有项目已经具备：

- 文本输入；
- 后端 URL 处理能力；
- Claim 提取；
- Tavily 实时检索；
- Evidence Room；
- 多阶段模型核验；
- Truth Score；
- JSON、Markdown、HTML 报告；
- Web 异步任务、SSE 实时事件和结果展示；
- 模型调用 trace 和 Request ID 字段。

V4 不重写现有核验算法。主要改动集中在：

1. Gonka 强制运行模式；
2. 普通链接输入闭环；
3. Gonka Request ID 全步骤追踪；
4. Web 推理轨迹展示；
5. 比赛基本要求验收。

## 4. 总体架构

```text
文本 / 普通网页链接
        │
        ▼
输入标准化与网页正文提取
        │
        ▼
Gonka：Claim 提取
        │
        ▼
实时互联网检索 → Evidence Room
        │
        ▼
Gonka：事实验证、质疑、陪审、聚合
        │
        ▼
Truth Score + 推理说明 + Request IDs
        │
        ├── Web 实时可视化
        └── JSON / Markdown / HTML 报告
```

外部检索负责取得实时互联网材料。Gonka 负责 Claim 提取、证据分析、事实判断和最终聚合。任何非 Gonka 模型结果不得进入正式 Truth Score。

## 5. 运行模式设计

### 5.1 开发模式

保留现有模式供本地开发和单元测试使用：

- `mock`；
- `model_routing_debug`；
- `pi_models`。

这些模式必须继续显示降级标记，不能标记为符合赛题要求的正式结果。

### 5.2 Gonka 正式模式

增加明确的正式运行配置：

```env
GTA_RUNTIME_PROFILE=competition
GTA_MODEL_PROVIDER=gonka
GONKA_BROKER_URL=<Gonka 官方文档提供的 gonkarouter.io API Endpoint>
GONKA_BROKER_API_KEY=<token>
GONKA_MODEL_CLAIM=<Gonka 支持的模型>
GONKA_MODEL_VERIFIER_A=<Gonka 支持的模型>
GONKA_MODEL_VERIFIER_B=<Gonka 支持的模型>
GONKA_MODEL_AGGREGATOR=<Gonka 支持的模型>
GTA_SEARCH_PROVIDER=api
TAVILY_API_KEY=<token>
GTA_ENABLE_URL_FETCH=true
```

`competition` 模式遵守以下规则：

1. `modelProvider` 必须为 `gonka`；
2. Router Endpoint 必须是 Gonka 官方提供的 `gonkarouter.io` Endpoint；
3. Gonka API Key 缺失时服务状态为未就绪，禁止创建核验任务；
4. 模型调用失败时任务失败或对应 Claim 明确失败；
5. 禁止自动使用 Mock、Pi 或本地 model-routing 替代失败的 Gonka 调用；
6. 非 Gonka 模型结果不能进入 Truth Score；
7. 所有成功的 AI 调用必须具有 Gonka Request ID；
8. Request ID 缺失时不得标记为 `gonka_live`。

### 5.3 正式运行状态

V4 保留两种 Gonka 状态：

- `gonka_live`：所有 AI 调用均通过 Gonka，且所有成功调用均保存 Request ID；
- `gonka_partial`：至少一个 Gonka 调用失败、Request ID 缺失或流程未完整完成。

`mock`、`model_routing_debug`、`pi_models` 只能作为开发状态。

## 6. Gonka Provider 设计

### 6.1 配置校验

在创建任务前执行正式配置校验：

```js
validateCompetitionConfig(config)
```

校验内容：

- `GTA_MODEL_PROVIDER === "gonka"`；
- `GONKA_BROKER_URL` 已配置；
- Endpoint 属于 Gonka 官方 `gonkarouter.io`；
- `GONKA_BROKER_API_KEY` 非空；
- 至少配置一个 Gonka 可用模型；
- 实时检索 Provider 可用。

校验失败返回清晰错误，不进入核验流程。

### 6.2 禁止自动 Mock fallback

当前 `GonkaModelProvider.completeJson()` 在 Gonka 调用失败后生成 Mock JSON。V4 修改为：

```text
开发模式：允许 Mock，但报告明确标记 mock
competition 模式：抛出 GonkaModelCallError，不生成 Mock 结果
```

错误结构：

```json
{
  "code": "gonka_model_call_failed",
  "stage": "extract_claims",
  "role": "claim_extractor",
  "model": "...",
  "message": "..."
}
```

### 6.3 AI 调用范围

下列调用必须通过 Gonka：

- Claim 提取；
- 独立事实验证；
- 质疑生成；
- 证据辩护；
- 陪审判断；
- 严重性评估；
- 最终 Truth Score 聚合；
- 模型输出 JSON 修复。

规则型文本处理、URL 校验、网页抓取、搜索请求、去重和哈希不属于模型推理，可以在本地执行。

## 7. Gonka Request ID 设计

### 7.1 追踪目标

每一次 Gonka 请求对应一条独立 trace。不能只保存最终聚合 Request ID。

每条 trace 至少包含：

```json
{
  "stepId": "step_0001",
  "stage": "extract_claims",
  "claimId": null,
  "role": "claim_extractor",
  "provider": "gonka",
  "model": "...",
  "requestId": "...",
  "requestIdSource": "response_header",
  "responseId": "...",
  "status": "ok",
  "latencyMs": 1200,
  "createdAt": "2026-07-12T00:00:00.000Z"
}
```

不得在报告和前端保存或展示 API Key、Authorization Header、完整私有 Prompt。

### 7.2 Request ID 获取

`GonkaModelProvider` 从 Gonka 官方响应规定的位置提取 Request ID。实现时以 Gonka 官方文档字段为准。

现有兼容字段可保留：

- `x-request-id`；
- `request-id`。

若官方文档规定其他 Header 或响应字段，增加明确映射，并保存 `requestIdSource`。不得把普通 `responseId` 未经确认地当作 Gonka Request ID。

### 7.3 JSON 修复请求

当前 JSON 修复会再次调用模型，但没有形成独立完整 trace。V4 将修复请求作为新的 Gonka 推理步骤：

```text
原始调用：step_0010
JSON 修复：step_0011，parentStepId=step_0010
```

两次调用分别保存 Request ID。

### 7.4 推理步骤状态

每条步骤状态限定为：

- `started`；
- `ok`；
- `failed`；
- `timeout`。

成功调用缺少 Request ID 时：

- trace 状态仍记录模型响应状态；
- `requestIdUnavailable=true`；
- 本次报告标记 `gonka_partial`；
- Web 显示“Gonka Request ID 不可用”。

## 8. 输入设计

### 8.1 支持类型

V4 支持：

1. 文本片段；
2. 普通网页链接。

输入采用互斥结构：

```json
{
  "inputType": "text",
  "text": "待核验文本"
}
```

或：

```json
{
  "inputType": "url",
  "url": "https://example.com/article"
}
```

一次任务只能提交一种输入类型。

### 8.2 Web 输入界面

输入区增加类型切换：

```text
[文本] [网页链接]
```

文本模式：

- 显示多行文本框；
- 长度限制保持 10–10,000 字符。

网页链接模式：

- 显示 URL 输入框；
- 仅允许公开 HTTP/HTTPS 地址；
- 显示“提取网页正文”阶段；
- 抓取失败时明确提示，不把 URL 字符串本身当成完整网页内容继续正式核验。

### 8.3 异步 API

扩展：

```text
POST /api/verifications
```

文本请求：

```json
{
  "inputType": "text",
  "text": "...",
  "budgetMode": "normal",
  "language": "zh"
}
```

URL 请求：

```json
{
  "inputType": "url",
  "url": "https://example.com/article",
  "budgetMode": "normal",
  "language": "zh"
}
```

任务管理器保存原始输入类型，并调用：

```js
verify({ text }, options)
```

或：

```js
verify({ url }, options)
```

### 8.4 网页正文提取

保留现有安全限制：

- 禁止 localhost；
- 禁止私网 IP；
- 限制重定向；
- 限制响应大小；
- 限制 Content-Type；
- 设置抓取超时。

提取顺序：

1. 使用现有 Tavily Extract；
2. Tavily Extract 不可用时使用受限 HTTP Fetch；
3. 两者均失败时任务停止，返回 `url_content_extraction_failed`。

成功后报告保存：

- 原始 URL；
- 域名；
- 页面标题；
- 抓取时间；
- 正文摘要或规范化文本；
- 提取方式。

## 9. 实时互联网核验设计

### 9.1 检索流程

每个 Claim 执行：

```text
Claim
  → 查询规划
  → 实时搜索
  → 结果相关性过滤
  → 证据去重
  → Evidence Room
  → Gonka 分析
```

现有 Tavily CLI/API、Evidence Room、相关性过滤和去重逻辑继续使用。

### 9.2 检索状态

每次检索保存：

```json
{
  "query": "...",
  "provider": "tavily_api",
  "status": "ok",
  "resultCount": 5,
  "searchedAt": "..."
}
```

状态限定为：

- `ok`：成功返回结果；
- `empty`：成功但无结果；
- `failed`：检索失败。

`failed` 不得解释为“互联网没有证据”。

### 9.3 证据最小字段

每条证据至少包含：

- Evidence ID；
- 标题；
- 来源域名；
- URL；
- 摘要；
- 检索时间；
- 与 Claim 的关系；
- 相关性；
- 内容哈希。

这些字段足以支持赛题要求的完整可溯源说明，不在 V4 增加额外复杂证据系统。

## 10. Truth Score 与结果输出

### 10.1 保留现有评分实现

V4 不重新设计 Truth Score 算法。继续使用现有：

- Claim 级评分；
- Evidence Room；
- 模型判断；
- 最终聚合；
- 0–100 Truth Score；
- Verdict；
- Verification Confidence；
- `whyNotHigher`；
- `whyNotLower`。

### 10.2 正式结果有效条件

正式 Truth Score 必须满足：

1. Claim 提取由 Gonka 完成；
2. 事实判断由 Gonka 完成；
3. 最终聚合由 Gonka 完成；
4. 实时检索链路被实际执行；
5. 不包含 Mock、Pi 或本地直连模型结果；
6. 报告完整披露失败的检索和模型步骤。

流程失败时不能输出伪装成完整核验的正式结果。

## 11. V4 报告结构

报告升级为：

```json
{
  "schemaVersion": "v4",
  "runMode": "gonka_live",
  "input": {},
  "claims": [],
  "eventEvidenceIndex": {},
  "truthScore": 78,
  "overallVerdict": "likely_supported",
  "summary": "...",
  "inferenceSteps": [],
  "gonka": {
    "router": "...",
    "modelsUsed": [],
    "requestIds": [],
    "totalRequests": 0,
    "missingRequestIdCount": 0
  },
  "compliance": {
    "allAiCallsViaGonka": true,
    "allSuccessfulCallsHaveRequestId": true,
    "realTimeSearchExecuted": true,
    "hasTraceableExplanation": true,
    "status": "compliant"
  },
  "warnings": [],
  "audit": {}
}
```

### 11.1 `inferenceSteps`

`inferenceSteps` 按时间排序，供 Web 和报告统一展示：

```json
[
  {
    "stepId": "step_0001",
    "stage": "extract_claims",
    "stageLabel": "提取事实声明",
    "role": "claim_extractor",
    "claimId": null,
    "model": "...",
    "requestId": "...",
    "status": "ok",
    "latencyMs": 1200
  }
]
```

### 11.2 合规状态计算

```text
compliant =
  所有 AI trace.provider === "gonka"
  AND 所有成功 AI trace.requestId 非空
  AND Claim 提取成功
  AND 实时检索已执行
  AND 最终聚合成功
```

不满足时：

```json
{
  "status": "non_compliant",
  "reasons": ["..."]
}
```

开发模式固定为 `non_compliant`，但仍可生成开发报告。

## 12. Web 可视化设计

### 12.1 保留现有工作台

继续展示：

- 当前阶段；
- Claim；
- Evidence Room；
- 模型席位；
- 活动流；
- Truth Score；
- Verdict；
- 推理理由；
- 报告链接。

### 12.2 新增“Gonka 推理轨迹”区域

最终结果区域新增：

```text
Gonka 推理轨迹
├── 提取事实声明
│   ├── Model
│   ├── Status
│   └── Request ID
├── Claim 1 独立验证
│   ├── Verifier A Request ID
│   └── Verifier B Request ID
├── Claim 1 质疑与陪审
│   ├── Challenger Request ID
│   ├── Juror 1 Request ID
│   └── Juror 2 Request ID
└── 最终聚合
    └── Aggregator Request ID
```

每个步骤显示：

- 阶段；
- Claim；
- 模型角色；
- 模型名称；
- 状态；
- Gonka Request ID；
- 调用时间；
- 调用耗时。

### 12.3 实时事件

`model.call_completed` 事件增加安全字段：

```json
{
  "stepId": "step_0001",
  "stage": "extract_claims",
  "claimId": null,
  "role": "claim_extractor",
  "provider": "gonka",
  "model": "...",
  "requestId": "...",
  "status": "ok",
  "latencyMs": 1200
}
```

前端 reducer 按 `stepId` 去重并更新步骤状态。SSE 断线恢复后，以任务快照和最终报告为准。

### 12.4 合规标识

页面顶部显示：

- `Gonka Live`：正式要求全部满足；
- `Gonka Partial`：调用、Request ID 或流程存在缺失；
- `Development Mode`：Mock、Pi 或本地模型调试。

只有 `Gonka Live` 使用正式成功样式。

## 13. Health API 设计

`GET /health` 增加不泄露密钥的就绪状态：

```json
{
  "status": "ok",
  "runMode": "gonka",
  "competitionReady": true,
  "checks": {
    "gonkaProviderConfigured": true,
    "gonkaEndpointConfigured": true,
    "gonkaApiKeyConfigured": true,
    "searchConfigured": true,
    "urlFetchEnabled": true
  }
}
```

`competitionReady=false` 时，Web 禁用“开始核验”，显示缺失配置名称，不显示配置值。

## 14. 错误处理

### 14.1 错误类型

- `competition_config_invalid`；
- `gonka_model_call_failed`；
- `gonka_request_id_missing`；
- `url_content_extraction_failed`；
- `search_failed`；
- `claim_extraction_failed`；
- `final_aggregation_failed`。

### 14.2 处理原则

- Gonka 失败：不使用其他模型替代；
- URL 正文提取失败：不只凭 URL 字符串继续核验；
- 检索失败：明确显示失败，不解释成无证据；
- Request ID 缺失：报告降级为 `gonka_partial`；
- 最终聚合失败：任务失败，不生成正式 Truth Score。

## 15. 代码改动范围

### 15.1 后端

| 文件 | 改动 |
|---|---|
| `demo/src/config/env.js` | 增加 competition profile、正式配置校验和 URL 默认配置 |
| `demo/src/gonka/gonkaClient.js` | competition 模式禁止 Mock fallback；完善 Request ID；为 JSON 修复生成独立 trace |
| `demo/src/core/orchestrator.js` | 构建 `inferenceSteps`、合规状态和严格失败策略 |
| `demo/src/input/normalizeInput.js` | URL 提取失败时支持正式模式硬失败；记录提取方式 |
| `demo/src/server.js` | 异步 API 支持 `inputType=text/url`；Health 返回 competition readiness |
| `demo/src/web/taskManager.js` | 保存并传递文本或 URL 输入 |
| `demo/src/web/taskReducer.js` | 汇总 inference step 快照 |
| `demo/src/web/eventTypes.js` | 明确推理步骤相关事件字段 |
| `demo/src/reports/inferenceReport.js` | 生成统一推理轨迹 |
| `demo/src/reports/generateMarkdownReport.js` | 展示各步骤 Request ID |
| `demo/src/reports/generateHtmlReport.js` | 展示各步骤 Request ID |

### 15.2 前端

| 文件 | 改动 |
|---|---|
| `demo/public/index.html` | 增加文本/网页链接切换和 Gonka 推理轨迹区域 |
| `demo/public/js/api.js` | 提交 `inputType`、`text` 或 `url` |
| `demo/public/js/state.js` | 保存输入类型和 inference steps |
| `demo/public/js/reducer.js` | 按 `stepId` 更新推理步骤 |
| `demo/public/js/render.js` | 展示 Gonka Request ID 时间线和合规状态 |
| `demo/public/js/language.js` | 增加 URL、推理轨迹和错误文案 |
| `demo/public/styles.css` | 增加输入切换和推理时间线样式 |

## 16. 测试方案

### 16.1 单元测试

- competition 配置缺失时拒绝创建任务；
- competition 模式禁止 Mock fallback；
- Gonka Header Request ID 正确解析；
- Request ID 缺失时标记 `gonka_partial`；
- JSON 修复请求生成独立 trace；
- URL 输入校验；
- URL 正文提取失败时正式任务失败；
- inference steps 按顺序生成；
- 合规状态计算正确；
- 前端 reducer 对推理步骤幂等。

单元测试可使用 Mock HTTP 响应验证代码，不作为比赛真实链路证明。

### 16.2 真实链路验收

最终验收必须使用真实 Gonka 和真实互联网检索，不使用 `--mock`、`model_routing_debug`、Pi provider 或手写报告。

#### 用例 A：文本输入

输入一条可公开核验的事实声明。

验收：

- Claim 提取成功；
- 实时搜索成功；
- Truth Score 为 0–100；
- 有可读推理说明；
- 所有 AI 调用 Provider 为 Gonka；
- 所有成功调用具有 Gonka Request ID；
- Web 显示完整推理步骤；
- 报告状态为 `compliant`；
- 运行模式为 `gonka_live`。

#### 用例 B：普通网页链接

输入一篇公开新闻或公共信息页面。

验收：

- 网页正文提取成功；
- 从正文提取 Claim；
- 执行实时外部检索；
- 输出 Truth Score 和推理说明；
- 每个 AI 步骤展示 Gonka Request ID；
- 报告状态为 `compliant`。

#### 用例 C：Gonka 调用失败

模拟或触发 Gonka 请求失败。

验收：

- 不切换到 Mock、Pi 或本地模型；
- Web 明确显示失败；
- 不生成伪装成正式结果的 Truth Score；
- 报告或任务状态记录失败步骤。

## 17. 基本验收标准

V4 完成标准严格对应赛题：

| 赛题要求 | V4 验收标准 |
|---|---|
| 接入 Gonka Router | 实际模型请求通过 Gonka 官方 `gonkarouter.io` Endpoint |
| 所有 AI 推理和验证通过 Gonka | 正式报告中不存在非 Gonka AI trace |
| 信息提取 | 支持文本片段和普通网页链接输入并提取 Claim |
| 实时全网数据与模型知识 | 实际执行实时搜索，并由 Gonka 模型结合证据分析 |
| 0–100% Truth Score | Web 和报告均输出标准化分数 |
| 完整可溯源推理说明 | 展示 Claim、证据、模型结论和评分理由 |
| 透明可视化界面 | Web 展示核验过程和最终结果 |
| 每一步 Gonka Request ID | 每次成功 AI 调用均可在 Web 和报告中找到对应 Request ID |

推文和图片不属于本次 V4 验收范围。

## 18. 实施顺序

1. 增加 competition 配置与启动校验；
2. 禁止 Gonka 失败后自动 Mock fallback；
3. 完成 Gonka Request ID 全调用追踪；
4. 为 JSON 修复请求增加独立 trace；
5. 打通异步 URL 输入和正文提取；
6. 生成统一 `inferenceSteps` 和 `compliance`；
7. Web 增加 Gonka 推理轨迹；
8. Markdown、HTML 报告展示全部 Request ID；
9. 补充单元测试；
10. 使用真实 Gonka 和真实检索完成文本、URL 两条验收链路。
