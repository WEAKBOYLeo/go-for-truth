# Gonka Truth Agent V3

Gonka Truth Agent V3 is a fact-verification demo for news, public claims, social posts, and Web3 incident statements. It keeps the V2 Gonka Router / cross-vendor consensus / evidence room / report anchoring stack, then implements the V3 adversarial protocol from `../V3-设计书.md`: clean-context meta-verdicts, rotating challenger roles, two-juror admission, an auditable indictment room, severity scoring, and three-model final aggregation.

## Quick Start

```bash
cd demo
npm test
node src/cli.js --text "某项目昨天被黑客攻击，损失 5000 万美元，团队试图隐瞒消息。" --mock
npm run serve
```

`--mock` runs the full V3 pipeline without external API keys. Reports are written to `reports/` as JSON, Markdown, and HTML.

## V3 Pipeline

1. Extract externally verifiable claims.
2. Build an Evidence Room with relevance gating, clustering, source quality, and hashes.
3. Run independent verifier priors (`verifier_a` / `verifier_b`) as reference signals.
4. For each claim, run the V3 challenge-jury loop:
   - one model raises an atomic challenge;
   - weak challenges are self-vetoed but kept in the audit trail;
   - two jurors independently judge validity and duplication;
   - admitted challenges enter the claim-level indictment room;
   - a full challenger cycle with no new admission marks saturation.
5. Score severity for every admitted indictment entry using three independent meta-verdicts.
6. Run final three-model aggregation to produce the event-level Truth Score v3.
7. Write JSON / Markdown / HTML reports and local or testnet anchor metadata.

## Run Modes

- `gonka_live`: Gonka Router is configured and all model calls return auditable request metadata.
- `gonka_partial`: Gonka is configured but one or more calls degrade, fallback, or need repair.
- `model_routing_debug`: project `model-routing.json` selects models, while API keys are read from a local SQLite secret DB.
- `pi_models`: local Pi model credentials are used for development fallback.
- `mock`: deterministic offline model/search providers are used for tests and demos.

Every report includes `degradationStatus`, V3 protocol degradation flags, model traces, request IDs, shard IDs, JSON repair counts, fallback markers, and indictment-room hashes.

## CLI

```bash
node src/cli.js --text "claim text"
node src/cli.js --url "https://example.com/news"
node src/cli.js --text "claim text" --mock
node src/cli.js --text "claim text" --pi-models
node src/cli.js --text "claim text" --model-routing
node src/cli.js --text "claim text" --model-routing --model-routing-path model-routing.json
```

Real Gonka verification requires `.env` values:

```bash
GONKA_BROKER_URL=https://api.gonkascan.com/v1
GONKA_BROKER_API_KEY=...
GTA_MODEL_PROVIDER=gonka
node src/cli.js --text "某项目昨天被黑客攻击，损失 5000 万美元，团队试图隐瞒消息。"
```

## Web Workbench and HTTP API

Start the server, then open `http://127.0.0.1:8787/`:

```bash
npm run serve
```

The Web V1 workbench submits text as a background task, restores state after refresh, consumes domain events over SSE, and reconciles the live view with the final JSON report. It exposes Claim navigation, model roles, Evidence Room, challenge/jury rounds, Indictment Room, severity scores, final model scores, Truth Score, reliability limits, and report links.

Endpoints:

```text
POST /api/verifications                    body: {"text":"...","budgetMode":"normal"}
GET  /api/verifications/:taskId            task snapshot for refresh recovery
GET  /api/verifications/:taskId/events     SSE stream; supports Last-Event-ID or ?after=
GET  /api/verifications/:taskId/report     final report; 409 while still running

POST /verify                               compatible synchronous API
GET  /reports/:id                          full JSON; add ?format=html or ?format=md
GET  /reports                              recent report index
GET  /health                               service, runtime, and Web queue status
```

The public async API does not accept `mock`, model-routing, provider, or secret controls from browser input. Runtime mode is selected by server configuration and disclosed in the UI.

## V3 Report Contents

- **V3 Adversarial Protocol**: participants, thresholds, simulated-identity degradation flags.
- **Verifier Priors**: independent `verifier_a` / `verifier_b` verdicts and consensus score.
- **Evidence Room**: relevance score, listing-page penalty, semantic clustering, source tier, quality profile, hashes.
- **Indictment Room**: admitted challenges, rejected/self-vetoed/duplicate candidates, jury scores, convergence trace.
- **Severity Scoring**: three scores per indictment entry plus disagreement level.
- **Final Aggregation**: three final model scores and atomic reasons; median score is exposed as Truth Score v3.
- **Audit Anchor**: report hash, evidence hashes, challenge-ledger hashes, indictment-room hashes, and timestamp/testnet metadata.

## Runtime Budgets and Stage Logs

Real API runs can be expensive because runtime depends on claim count, search fanout, and V3 saturation. Use a budget mode to tune this:

```bash
node src/cli.js --text "claim text" --model-routing --budget fast
node src/cli.js --text "claim text" --model-routing --budget normal
node src/cli.js --text "claim text" --model-routing --budget strict
```

- `fast`: fewer claims, fewer searches, one saturation cycle; best for quick API smoke tests.
- `normal`: balanced default.
- `strict`: more claims, more search results, more V3 cycles and stricter saturation.

Stage logs are emitted to stderr and also written into `report.runtime.stageSummary`:

```bash
node src/cli.js --text "claim text" --model-routing --budget fast --stage-log verbose
```

Useful env overrides include `GTA_MAX_CLAIMS`, `GTA_INITIAL_QUERY_BUDGET`, `GTA_SEARCH_RESULTS_PER_QUERY`, `GTA_V3_REQUIRED_SATURATION_CYCLES`, `GTA_STAGE_TIMEOUT_MS`, and per-stage values like `GTA_TIMEOUT_V3_CHALLENGE_JURY_MS`.

## Model Routing Debug Layer

`model-routing.json` is the debugging model access layer. It does not store API keys. It maps roles to provider/model IDs and non-secret provider metadata. API keys are resolved from `.local/model-secrets.sqlite`.

The default routing config currently maps all roles and all three V3 judge identities to:

```text
deepseek/deepseek-v4-flash
```

This is intentionally marked as `debug_same_model`, not as three independent vendors. Reports expose this under `modelRouting`, `v3Protocol.participants`, and `degradationStatus.v3ProtocolDegradations`.

To migrate existing Pi provider keys once into the local DB:

```bash
node scripts/importModelSecrets.js --source ~/.pi/agent/models.json --db .local/model-secrets.sqlite
```

After migration, runtime model routing does not read `models.json`; it reads only `model-routing.json` and the local SQLite DB.

## Environment

Copy `.env.example` to `.env` and fill only the services you need.

Important variables:

- `GONKA_BROKER_URL`, `GONKA_BROKER_API_KEY`
- `GONKA_MODEL_CLAIM`, `GONKA_MODEL_VERIFIER_A`, `GONKA_MODEL_VERIFIER_B`
- `GONKA_MODEL_CHALLENGER`, `GONKA_MODEL_REBUTTER`, `GONKA_MODEL_AGGREGATOR`, `GONKA_MODEL_A/B/C`
- `GTA_MODEL_ROUTING_PATH` for debug model routing
- `GTA_MODEL_SECRET_DB` for local SQLite provider API keys
- `GTA_V3_SELF_VETO_THRESHOLD`, `GTA_V3_JURY_ADMISSION_THRESHOLD`, `GTA_V3_MAX_CHALLENGE_CYCLES`
- `GTA_SEARCH_PROVIDER`, `TAVILY_COMMAND`, `TAVILY_API_KEY`
- `GTA_ANCHOR_MODE`, `GTA_ANCHOR_TX_HASH`, `GTA_ANCHOR_EXPLORER_URL`
- `GTA_REPORTS_DIR`, `HOST`, `PORT`

Search defaults to `GTA_SEARCH_PROVIDER=auto`, which tries the local `tavily search --json` command first, then the Tavily API key, then an empty search fallback. Mock mode uses deterministic in-memory search results.

## Validation

```bash
npm test
node src/cli.js --text "某项目昨天被黑客攻击，损失 5000 万美元，团队试图隐瞒消息。" --mock
```
