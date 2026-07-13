# Gonka Truth Agent V4

Gonka Truth Agent V4 是面向新闻、公共声明和普通网页的事实核验工作台。系统执行 Claim 提取、实时互联网检索、多模型质疑/陪审/聚合，输出 0–100 Truth Score、证据链、推理说明和每次 Gonka 调用的 Request ID。

V4 对应 `../design-V4.md` 与 `../赛题.md`。当前范围支持文本和普通网页链接；暂不实现图片、OCR、深伪检测和推文专用解析。

## 快速开始

```bash
cd demo
npm test
cp .env.example .env
npm run serve
```

打开 `http://127.0.0.1:8787/`。

开发态 Mock 验证：

```bash
node src/cli.js --text "某项目昨天被黑客攻击，损失 5000 万美元。" --mock
```

Mock 只验证流程，报告固定为 `non_compliant`，不能作为比赛真实链路证明。

## Competition 正式模式

```env
GTA_RUNTIME_PROFILE=competition
GTA_MODEL_PROVIDER=gonka
GONKA_BROKER_URL=<gonkarouter.io 官方控制台提供的 OpenAI-compatible endpoint>
GONKA_BROKER_API_KEY=<token>
GONKA_MODEL_CLAIM=moonshotai/Kimi-K2.6
GONKA_MODEL_VERIFIER_A=moonshotai/Kimi-K2.6
GONKA_MODEL_VERIFIER_B=MiniMaxAI/MiniMax-M2.7
GONKA_MODEL_CHALLENGER=MiniMaxAI/MiniMax-M2.7
GONKA_MODEL_REBUTTER=moonshotai/Kimi-K2.6
GONKA_MODEL_AGGREGATOR=moonshotai/Kimi-K2.6
GTA_SEARCH_PROVIDER=api
TAVILY_API_KEY=<token>
GTA_ENABLE_URL_FETCH=true
```

Competition 模式强制：

- 所有 AI 调用使用 `gonka` provider；
- Router Endpoint 域名属于 `gonkarouter.io`；
- Gonka 或检索配置缺失时禁止创建任务；
- Gonka 调用失败时直接失败，禁止 Mock/Pi/routing fallback；
- URL 正文提取失败时停止任务，不使用 URL 字符串伪装正文；
- 每次成功 AI 调用独立记录 Request ID；
- JSON 修复调用生成独立 trace，并通过 `parentStepId` 关联原请求；
- 只有完整满足要求的报告标记 `runMode=gonka_live`、`compliance.status=compliant`。

`GET /health` 返回不含密钥的 `competitionReady`、`checks` 和 `readinessReasons`。

## 输入与 API

异步文本任务：

```http
POST /api/verifications
Content-Type: application/json

{"inputType":"text","text":"待核验完整陈述","budgetMode":"normal","language":"zh"}
```

异步网页任务：

```http
POST /api/verifications
Content-Type: application/json

{"inputType":"url","url":"https://example.com/article","budgetMode":"normal","language":"zh"}
```

接口：

```text
POST /api/verifications
GET  /api/verifications/:taskId
GET  /api/verifications/:taskId/events
GET  /api/verifications/:taskId/report
POST /verify
GET  /reports
GET  /reports/:id?format=json|md|html
GET  /health
```

网页提取优先使用 Tavily Extract API；不可用时使用受限 HTTP Fetch。HTTP Fetch 禁止 localhost、私网地址和危险重定向，并限制超时、Content-Type、响应大小及重定向次数。

## V4 报告

JSON、Markdown、HTML 报告包含：

- `schemaVersion: "v4"`；
- `runMode` 与 `compliance`；
- 原始输入、网页标题、域名、提取时间和提取方式；
- Claim、Evidence Room、检索状态和内容哈希；
- verifier、challenger、juror、severity、aggregator 结果；
- `inferenceSteps`：阶段、角色、模型、Claim、状态、耗时、Request ID；
- `gonka`：Router、模型、Request ID 集合、请求总数和缺失数；
- Truth Score、Verdict、Verification Confidence、`whyNotHigher`、`whyNotLower`；
- 审计哈希与可选时间戳/测试网锚定信息。

## 运行模式

- `gonka_live`：Competition 要求完整满足；
- `gonka_partial`：Gonka 调用成功但 Request ID 或流程完整性不足；
- `model_routing_debug`：本地 routing 调试；
- `pi_models`：Pi 模型开发模式；
- `mock`：确定性离线测试。

除 `gonka_live + compliant` 外，均不能作为赛题正式验收结果。

## 验证

```bash
npm test
node --check src/gonka/gonkaClient.js
node --check src/core/orchestrator.js
```

真实验收必须配置真实 Gonka Token 和 Tavily Key，分别跑文本、普通网页链接、Gonka 失败三类用例；禁止使用 `--mock`、`model_routing_debug`、Pi provider 或手写 fixture 冒充真实链路结果。
