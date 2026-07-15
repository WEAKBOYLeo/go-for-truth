# Gonka Truth Agent V4

Gonka Truth Agent V4 是面向新闻、公共声明和普通网页的事实核验工作台。系统把输入拆为可核验 Claim，检索实时互联网证据，再由多模型完成独立验证、质疑、陪审、严重性评估和最终聚合，输出 0–100 Truth Score、证据链、推理轨迹、可靠性状态和 Gonka Request ID。

当前支持文本和公开 HTTP/HTTPS 网页链接。不支持图片上传、OCR、深伪检测或推文专用解析。设计背景见 [`doc/design-V4.md`](doc/design-V4.md) 和 [`doc/赛题.md`](doc/赛题.md)。

## 重点能力：分型检索与模型信息筛选

Claim 提取会在同一 Claim ID 下保存中英文变体、`current_news | factual` 类型、知识领域、实体和跨语言不变量。任务启动时固定 UTC `referenceTime`；“今天、昨天、最近、近期、本周、本月、今年、刚刚、目前”等相对时间会解析为可审计时间范围，并强制按时效新闻处理。

时效新闻先分别检索新华社、央视、人民日报组成的中文池，以及 AP、BBC、NHK、Reuters 组成的英文池，每池最多 10 条。事实型 Claim 只检索 Smithsonian、Encyclopaedia Britannica、British Museum，最多 10 条。K2.6 信息筛选模型读取标题、摘要、来源和发布日期，从高可信候选中最多选择 6 条直接支持或反驳 Claim 的证据；随后执行一轮无域名限制的 Tavily 搜索，从 10 条候选中最多选择 2 条。白名单证据统一记录 `sourceWeight: 1`。

Evidence Room 活跃区只包含支持与反对证据。旧词汇阈值门控不再决定准入；背景、含糊、时间不符和无法建立直接关系的结果由模型筛选驳回。URL 规范化、去重、聚类、质量分析、查询日志和内容哈希继续保留。后续 Challenger 搜索必须先给出假设、查询理由和预期证据；每轮 Tavily 返回 5 条，信息筛选最多接纳 1 条，全部不成立时只驳回结果并保留设想。

当前能力面向文本和可审计搜索摘录，支持 JSON、Markdown、HTML 与 Web 状态展示。它不等同于专业分类学或临床数据库结论，也不包含图片鉴种、标本鉴定、医学诊断或多媒体取证。

## 环境要求

- Node.js `>=24`
- Competition 模式：有效的 Gonka Broker API Key 和 Tavily API Key
- 可选调试模式：本地 Pi 模型配置，或 `model-routing.json` 配合本地 SQLite 密钥库

项目使用 Node.js 内置模块，无编译步骤。

## 快速开始

先运行自动化测试：

```bash
npm test
```

无需外部凭据的 Mock CLI：

```bash
npm run verify -- --text "某项目昨天被黑客攻击，损失 5000 万美元。" --mock
```

启动 Mock Web 工作台：

```bash
GTA_USE_MOCKS=true npm run serve
```

打开 `http://127.0.0.1:8787/`。Mock 只验证流程，报告会标记为 `runMode: mock` 和 `compliance.status: non_compliant`，不能作为真实事实核验或比赛验收结果。

## Competition 正式模式

复制配置模板并填写密钥：

```bash
cp .env.example .env
npm run serve
```

至少确认以下配置有效：

```env
GTA_RUNTIME_PROFILE=competition
GTA_MODEL_PROVIDER=gonka
GONKA_BROKER_URL=https://api.gonkarouter.io/v1
GONKA_BROKER_API_KEY=<token>
GTA_SEARCH_PROVIDER=api
TAVILY_API_KEY=<token>
GTA_ENABLE_URL_FETCH=true
```

`.env.example` 已包含各模型角色、运行预算、超时、报告目录和服务监听配置。不要提交 `.env` 或输出其中的密钥。

启动后检查就绪状态：

```bash
curl http://127.0.0.1:8787/health
```

只有 `runtimeProfile` 为 `competition` 且 `competitionReady` 为 `true` 时，服务才接受 Competition 异步任务。正式模式执行以下限制：

- 所有 AI 调用使用 `gonka` Provider；
- Broker Endpoint 必须属于 `gonkarouter.io`；
- Gonka 或 Tavily 配置缺失时拒绝创建任务；
- Gonka 调用失败时任务失败，不使用 Mock、Pi 或 routing fallback；
- URL 正文提取失败时停止任务，不把 URL 字符串冒充正文；
- 每次成功 AI 调用记录独立 Request ID；
- JSON 修复调用生成独立 trace，并用 `parentStepId` 关联原请求。

完整满足要求的报告才会标记：

```text
runMode: gonka_live
compliance.status: compliant
```

真实 CLI 核验会读取项目根目录 `.env`：

```bash
npm run verify -- --text "待核验完整陈述" --budget medium
npm run verify -- --url "https://example.com/article" --budget medium
```

CLI 输出报告 ID、Truth Score、Verdict，以及 JSON、Markdown、HTML 文件路径。

## 开发调试模式

### Model Routing

`model-routing.json` 保存 Provider、模型和角色路由，不保存 API Key。凭据存入 `.local/model-secrets.sqlite`。

可从本地 Pi 模型配置导入 Provider 凭据：

```bash
node scripts/importModelSecrets.js
npm run verify -- --text "待核验完整陈述" --model-routing
```

导入脚本默认读取 `~/.pi/agent/models.json`；也支持 `--source` 和 `--db`。脚本不打印 API Key。routing 结果标记为 `model_routing_debug`，不属于 Competition 合规证明。

### Pi Models

```bash
npm run verify -- --text "待核验完整陈述" --pi-models
```

Pi 模式读取本地模型配置，报告标记为 `pi_models`。CLI 还支持：

```text
--model-routing-path <path>
--budget fast|medium|forever
--stage-log silent|summary|verbose
```

## Web 与 API

服务默认监听 `127.0.0.1:8787`，可通过 `HOST` 和 `PORT` 修改。Web 工作台支持中英文界面、文本/URL 输入、异步任务进度、SSE 实时事件、证据筛选、模型轨迹和历史报告查看。

异步文本任务：

```http
POST /api/verifications
Content-Type: application/json

{"inputType":"text","text":"待核验完整陈述","budgetMode":"medium","language":"zh"}
```

异步网页任务：

```http
POST /api/verifications
Content-Type: application/json

{"inputType":"url","url":"https://example.com/article","budgetMode":"medium","language":"zh"}
```

接口：

```text
GET  /health
POST /api/verifications
GET  /api/verifications/:taskId
GET  /api/verifications/:taskId/events
GET  /api/verifications/:taskId/report
POST /verify
GET  /reports
GET  /reports/:id?format=json|md|html
```

异步 API 约束：

- 文本长度：10–10000 字符；
- URL：公开 HTTP/HTTPS 地址，最长 2048 字符；
- `budgetMode`：`fast`、`medium` 或 `forever`；旧值 `normal`、`strict` 分别兼容映射到 `medium`、`forever`；
- `language`：`zh` 或 `en`；
- 请求体上限：1 MB。

任务队列和 SSE 事件保存在进程内，服务重启后任务状态丢失。完成的报告写入 `reports/`，或写入 `GTA_REPORTS_DIR` 指定目录。默认同时运行 1 个任务、最多排队 10 个，可通过 `GTA_WEB_MAX_CONCURRENT_TASKS` 和 `GTA_WEB_MAX_QUEUED_TASKS` 调整。

质疑强度：

- `fast`：只执行初始证据检索；A、B、C 三个席位各担任一次质疑者；不执行质疑后补搜；一轮后聚合结果。
- `medium`：最多三轮；每轮包含 A、B、C 三次质疑机会；第一轮每位质疑者最多执行一次定向补搜；某一整轮没有新质疑准入时提前停止。
- `forever`：最多十轮；每轮每位质疑者最多执行一次定向补搜；某一整轮没有新质疑准入时提前停止；连续有新质疑时运行至十轮安全上限。
- Challenger 不得重复、改写、缩小、扩大或提出已被现有争议事项覆盖的质疑。没有独立新质疑时必须返回 `giveUp: true`，该回合记录为主动放弃且不进入双辩护。

## 核验流程

```text
文本 / 普通网页链接
  -> 输入标准化与网页正文提取
  -> 原子 Claim 提取、新闻/事实分型、相对时间解析
  -> 高可信白名单定向检索
  -> K2.6 信息筛选（新闻最多 20 选 6；事实最多 10 选 6）
  -> Tavily 开放全网 10 选 2
  -> 支持/反对 Evidence Room 与去重
  -> 独立验证、质疑与反驳
  -> V3 对抗式质疑、双陪审和收敛
  -> 严重性评估与最终聚合
  -> Truth Score、可靠性与合规判定
  -> 审计哈希与 JSON/Markdown/HTML 报告
```

URL 提取优先使用 Tavily Extract；条件允许时可使用 Tavily CLI，最后使用受限 HTTP Fetch。HTTP Fetch 拒绝 localhost、私网/保留地址和解析到私网的域名，并限制重定向、超时、Content-Type 和响应大小。

检索状态明确区分 `ok`、`empty` 和 `failed`。检索失败不会被解释为“互联网没有证据”，而会进入 warnings 和可靠性状态。

## 报告与运行模式

V4 报告包含：

- `schemaVersion: "v4"`；
- `runMode`、`compliance`、`degradationStatus`、`reliabilityStatus`；
- 原始输入、网页标题、域名、提取时间和方式；
- Claim 类型、时间基准、解析时间范围、Evidence Room、信息筛选日志、查询理由、证据关系和内容哈希；
- verifier、challenger、juror、severity、aggregator 结果；
- `inferenceSteps` 中的阶段、角色、模型、状态、耗时和 Request ID；
- Truth Score、Verdict、Verification Confidence、`whyNotHigher`、`whyNotLower`；
- 审计哈希和可选锚定记录。

运行模式：

| 模式 | 用途 | Competition 合规 |
| --- | --- | --- |
| `gonka_live` | 完整 Gonka 正式链路 | 需同时满足 `compliance.status: compliant` |
| `gonka_partial` | Gonka 调用、Request ID 或流程不完整 | 否 |
| `model_routing_debug` | 本地 routing 调试 | 否 |
| `pi_models` | Pi 本地模型开发 | 否 |
| `mock` | 离线流程测试 | 否 |

Truth Score 与 Verification Confidence 含义不同。可靠性门控会降低 Verification Confidence，但当前实现不改写语义 Truth Score；解读结果时必须同时检查 `reliabilityStatus`。

默认锚定模式只生成 `pending_local_proof`，不是已广播的链上交易。只有配置交易哈希或浏览器 URL 后，报告才记录 `testnet_tx` 锚定信息。

## 测试与验收

自动化测试：

```bash
npm test
node --check src/gonka/gonkaClient.js
node --check src/core/orchestrator.js
```

`npm test` 包含 Mock、fixture 和注入 Provider，只验证单元、集成、Web API、报告 schema 与配置行为，不等于真实链路验收。

真实验收必须使用真实 Gonka 和 Tavily 配置，至少检查文本输入、普通网页链接、Gonka 失败三类场景，并核对：

- `runMode` 和 `compliance.status`；
- `reliabilityStatus` 与 warnings；
- 实际检索 query log；
- 每次模型调用的 trace 和 Request ID；
- JSON、Markdown、HTML 报告一致性。

禁止用 `--mock`、`model_routing_debug`、Pi Provider 或手写 fixture 冒充真实链路结果。密钥、网络、检索或模型失败造成的降级必须明确披露。

## 项目结构

```text
src/core/          核验总编排
src/config/        环境配置与 Competition 校验
src/input/         文本和 URL 标准化
src/evidence/      检索、证据质量、Evidence Room
src/consensus/     独立验证与共识
src/challenge/     质疑、反驳和 Ledger
src/v3/            对抗式陪审、严重性与最终聚合
src/scoring/       Truth Score 与语义事实槽
src/gonka/         Gonka/Pi Provider、Prompt 和 JSON 解析
src/models/        开发态模型路由与密钥库
src/web/           任务队列、内存状态与 SSE
src/reports/       JSON、Markdown、HTML 报告生成
src/audit/         稳定哈希与锚定记录
public/            Web 工作台
scripts/           本地凭据导入工具
tests/             Node 原生测试
reports/           生成报告与已有基线
doc/               赛题、设计和测试资料
```

## 安全说明

- `.env`、`.local/` 和 SQLite 文件已加入 `.gitignore`；不要提交或打印密钥。
- 模型路由配置不得包含 API Key；凭据只放环境变量或本地 SQLite。
- 服务当前无鉴权且 CORS 为 `*`，默认仅绑定 `127.0.0.1`。不要直接暴露到公网。
- 报告不得包含 API Key、Bearer Header、模型密钥数据库内容或完整私有 Prompt。
