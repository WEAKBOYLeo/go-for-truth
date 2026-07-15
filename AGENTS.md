<!-- pi:init:auto -->
# Gonka Truth Agent V4 项目手册

## 项目简介

- 本仓库实现 Gonka Truth Agent V4：面向新闻、公共声明和普通网页的事实核验工作台。
- 当前输入仅支持文本和公开 HTTP/HTTPS 网页链接。主流程依次执行输入标准化、Claim 提取、查询规划、实时检索、Evidence Room 构建、多模型验证/质疑/陪审、严重性评估、Truth Score 聚合、审计记录和报告生成。
- 输出采用 `schemaVersion: "v4"`，包含 0–100 Truth Score、Verdict、Verification Confidence、证据与质疑记录、模型调用 trace、Gonka Request ID、可靠性/合规状态以及审计哈希。
- 正式目标是证据优先、多模型交叉、失败与不确定性可见、过程可追溯。`doc/` 提供赛题与设计背景；运行行为以当前源码和配置为准。

## 技术栈

- Node.js `>=24`，原生 ESM（`package.json` 的 `type: module`）。
- 后端使用 `node:http`；测试使用 `node:test` 和 `node:assert`；本地模型密钥库使用 Node 内置 `node:sqlite`。
- 前端为无框架 HTML/CSS/浏览器 ESM，通过 Fetch 调用 API，通过 `EventSource` 消费 SSE。
- 外部能力包括 Gonka OpenAI-compatible Chat Completions，以及 Tavily API/CLI 检索与网页提取；URL 提取还可降级到受限 HTTP Fetch。
- 无编译步骤；报告直接写为 JSON、Markdown 和 HTML。

## 目录导览

- `src/core/`：核验总编排和公共判定类型。
- `src/config/`、`src/runtime/`：环境配置、Competition 校验、预算和阶段监控。
- `src/input/`、`src/claims/`、`src/query/`：输入标准化、Claim 提取与检索规划。
- `src/evidence/`：搜索 Provider、证据相关性/质量、Evidence Room 和全局证据索引。
- `src/consensus/`、`src/challenge/`、`src/convergence/`、`src/v3/`：独立验证、质疑/反驳、收敛控制、陪审和最终聚合。
- `src/scoring/`：语义事实槽、Claim 评分、总分语义与 Truth Score。
- `src/gonka/`、`src/models/`、`src/prompts/`：Gonka/Pi/routing 模型 Provider、JSON 解析修复、路由和 Prompt Registry。
- `src/audit/`、`src/reports/`：稳定哈希、锚定记录与三种报告格式。
- `src/web/`：异步任务队列、内存 Task Store、事件归约、SSE 和静态文件服务。
- `public/`：Web 工作台；状态由事件流增量更新，完成后与最终报告对账。
- `tests/`：Node 原生单元、集成、Web API、报告 schema 和配置测试。
- `scripts/`：本地维护脚本；`importModelSecrets.js` 将 Provider 凭据导入本地 SQLite，不打印 API Key。
- `model-routing.json`：开发态模型路由元数据，不应包含密钥；凭据从本地 SQLite 解析。
- `reports/`：运行生成的 JSON/Markdown/HTML 报告及已有基线结果。
- `doc/`：V4、前端、赛题和测试资料，不是运行时配置。

## 关键入口文件

- `src/cli.js`：命令行入口，解析文本/URL、Provider、预算和阶段日志参数，调用 `verify()` 并输出报告路径。
- `src/server.js`：HTTP 服务入口；提供健康检查、异步核验任务、SSE、同步 `/verify`、报告读取和静态前端。
- `src/index.js`：库入口，导出 `verify`、报告生成器、哈希和基础判定函数。
- `src/core/orchestrator.js`：完整核验管线；负责阶段事件、降级/可靠性/合规判定、审计和报告落盘。
- `src/config/env.js`：`.env` 加载、默认值、运行模式选择及 Competition fail-closed 校验。
- `src/gonka/gonkaClient.js`：Gonka 请求、重试、Request ID、JSON 修复 trace 和开发态 fallback。
- `public/index.html` 与 `public/js/app.js`：Web 页面和浏览器启动入口。

## 常用命令

```bash
npm run verify -- --text "待核验内容" --mock
npm run verify -- --url "https://example.com/news" --mock
npm run serve
npm test
```

- CLI 还支持 `--pi-models`、`--model-routing`、`--model-routing-path`、`--budget fast|normal|strict` 和 `--stage-log silent|summary|verbose`。
- 服务默认监听 `http://127.0.0.1:8787`；可通过 `HOST`、`PORT` 调整。
- `npm test` 执行 `node --test tests/*.test.js`。测试套件包含 Mock、fixture 和注入 Provider，只证明相应自动化行为，不等于真实链路验收。

## 架构与运行模式

- `verify()` 先加载配置并在 Competition 模式校验就绪状态，再按运行预算执行各阶段；每个阶段和模型调用可发送结构化事件。
- Web 任务默认单并发、最多排队 10 个；Task Store 和 SSE 事件只保存在进程内，服务重启后任务状态丢失。完成报告持久化到 `reports/`（或 `GTA_REPORTS_DIR`）。
- `gonka_live` 表示完整 Gonka 链路；`gonka_partial` 表示调用、Request ID 或流程完整性不足；`model_routing_debug`、`pi_models`、`mock` 均为开发模式。
- 只有 Competition 模式、全部 AI 调用经 Gonka、成功调用均有 Request ID、Claim 提取/实时检索/最终聚合完成时，报告才是 `compliance.status: compliant`。
- 开发模式允许部分 Claim 或 V3 流程降级并把原因写入 warnings/reliability；Competition 模式对配置、Gonka 调用和 URL 正文提取失败采用 fail-closed。
- 默认锚定不是已广播链上交易：未配置交易哈希或浏览器 URL 时，`anchorOnChain.js` 只生成 `pending_local_proof`。不得将其描述为已上链。

## 测试策略

- 修改纯函数或单模块时运行对应测试；共享编排、报告 schema、Provider、Web 事件/API 改动应运行完整 `npm test`。
- 用户笼统要求“测试”“跑测试”“测一下”或“测试分数”时，默认还要走真实链路：真实 Claim extraction、真实检索、真实模型路由/多模型、真实报告生成和评分聚合。
- 除非用户明确要求 Mock、模拟、单元测试或 fixture，不得用 `--mock`、`mock: true`、Mock Provider 或手写 fixture 冒充真实测试结果。
- 真实验收结论应核对报告的 `runMode`、`compliance`、`reliabilityStatus`、检索 query log 和模型 traces。密钥、网络、检索或模型失败造成的降级必须明确报告，不能当作真实成功或“没有证据”。

## 开发约定

- 使用 ESM 和带 `.js` 后缀的相对导入；优先沿用现有小模块和结构化对象，不用字符串拼接替代报告、事件或配置结构。
- 保持 Claim、Evidence、Challenge/Indictment、Inference Step 的 ID 与关联字段可追踪；新增模型请求时保留 `stepId`、阶段、角色、模型、状态，Gonka 成功调用还应记录真实 Request ID。
- JSON 修复是独立模型请求，trace 通过 `parentStepId` 关联原调用；不要把 response ID 猜作 Gonka Request ID。
- 检索状态区分 `ok`、`empty`、`failed`；失败不能解释为互联网不存在证据。降级、超时、fallback 和证据不足应进入结构化状态或 warnings。
- 前后端共享的任务事件或报告字段变更时，同步检查 `src/web/taskReducer.js`、`public/js/reducer.js`、`public/js/render.js` 和相关测试。
- 报告结构变更时同步检查 JSON、Markdown、HTML 生成器、Web 展示及 `tests/reportSchema.test.js`；保留 `schemaVersion: "v4"`，除非任务明确要求迁移 schema。
- Truth Score 与 Verification Confidence 是不同语义；当前 Reliability Gate 降低置信度但不改写语义 Truth Score，修改时不得混用。
- 输入、预算和语言校验应保持 CLI、HTTP API 与前端一致；Web API 当前文本限制为 10–10000 字符，URL 限制为公开 HTTP/HTTPS 且最长 2048 字符。

## 安全限制

- 不读取、打印、写入报告或提交 `.env`、API Key、Bearer Header、模型密钥数据库内容或完整私有 Prompt。`.env`、`.local/` 和 SQLite 文件已由 `.gitignore` 排除。
- `model-routing.json` 只保存 Provider/模型/角色路由；本地 routing 凭据应通过 `src/models/modelSecretStore.js` 管理的 SQLite 获取。
- 保留 URL 抓取的 SSRF 防护：只允许 HTTP/HTTPS，拒绝 localhost、私网/保留地址及解析到私网的域名，并限制重定向、响应大小、Content-Type 和超时。
- HTTP 服务无鉴权且 CORS 为 `*`，默认仅绑定 `127.0.0.1`。未经明确安全设计，不要改为公网监听或把它描述为可直接公网部署。
- Competition 配置要求官方 `gonkarouter.io` Endpoint、Gonka Provider/Key、Tavily API 检索和 URL Fetch 就绪；不得通过 fallback 绕过其校验。
<!-- /pi:init -->
