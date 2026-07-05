# Gonka Truth Agent V1

V1 implements a CLI-first fact verification loop based on the Neutral Adversarial Doubt Protocol.

## Quick Start

```bash
cd V1
pnpm verify -- --text "某项目昨天被黑客攻击，损失 5000 万美元，团队试图隐瞒消息。" --mock
pnpm test
```

`--mock` runs the full pipeline without external API keys. `--pi-models` reads `~/.pi/agent/models.json` and uses local Pi model credentials for reasoning. Without either flag, configure `.env` or environment variables for Tavily and Gonka.

## Commands

```bash
pnpm verify -- --text "claim text"
pnpm verify -- --url "https://example.com/news"
pnpm verify -- --text "claim text" --mock
pnpm verify -- --text "claim text" --pi-models
```

## Environment

Copy `.env.example` to `.env` and fill values when using real services:

- `TAVILY_API_KEY` if using direct API mode
- local `tavily` command if using CLI mode, which can reuse the existing key-rotating wrapper
- `GONKA_BROKER_URL`
- `GONKA_BROKER_API_KEY`
- `GONKA_MODEL` or role-specific `GONKA_MODEL_A/B/C`

Search defaults to `GTA_SEARCH_PROVIDER=auto`, which tries local `tavily search --json` first, then direct Tavily API, then mock fallback. Set `GTA_SEARCH_PROVIDER=cli` to force reuse of the local key-rotating Tavily wrapper.

For Pi model mode, use `--pi-models` or set `GTA_MODEL_PROVIDER=pi`. V1 maps roles as:

- Claim extractor / aggregator: `ds-v4-flash`
- Challenger: `pro` (`deepseek-v4-pro`)
- Rebutter: `local-minimax` (`minimax2.7`)

## Output

Reports are written to `reports/`:

- JSON report for audit and regression checks
- Markdown report for human review and demo
