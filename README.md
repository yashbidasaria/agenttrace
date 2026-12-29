# Agenttrace

[![CI](https://github.com/yashbidasaria/agenttrace/actions/workflows/ci.yml/badge.svg)](https://github.com/yashbidasaria/agenttrace/actions/workflows/ci.yml)
![license](https://img.shields.io/badge/license-MIT-lightgrey)

Waterfall traces for tool-using agents. Inspect model calls, prompts, tool args, tokens, and estimated cost from a JSONL file — or live-ingest over HTTP. No LangSmith account.

![Agenttrace waterfall](docs/screenshot.png)

## Quick start

Node 20.9+ (`.nvmrc` pins 24).

```bash
git clone https://github.com/yashbidasaria/agenttrace
cd agenttrace
nvm use
npm install
npm test
npm run dev
```

Open [http://127.0.0.1:3333](http://127.0.0.1:3333). The sample support-agent trace loads automatically. **Live** is on, so ingest shows up without a refresh.

```bash
npx tsx src/cli.ts traces/sample-support-agent.jsonl --port 3333
# POST live spans (local only — the UI binds 127.0.0.1, no auth):
curl -X POST http://127.0.0.1:3333/api/v1/ingest --data-binary @traces/sample-support-agent.jsonl
```

From a clone, `npx tsx src/cli.ts ./run.jsonl` is the one-liner. `view` / `collect` / `parse` still work. The CLI uses `next dev` unless you pass `--prod` after `npm run build`.

The `agenttrace` bin is meant to be run from this repo (`npx agenttrace` after `npm install` here). It is not a standalone global tool yet.

## Span format (JSONL)

One JSON object per line:

```json
{"id":"sp_llm","traceId":"trc_1","parentId":"sp_run","name":"llm.plan","kind":"llm","startTime":1735488000120,"endTime":1735488001400,"status":"ok","model":"gpt-4.1","tokensIn":842,"tokensOut":196,"prompt":"Triage this ticket."}
```

| field | notes |
| --- | --- |
| `kind` | `agent` \| `llm` \| `tool` \| `chain` \| `retriever` \| `embedding` |
| `startTime` / `endTime` | epoch ms, unix seconds, or ISO-8601. Numeric `id` / `parentId` / `traceId` are accepted. |
| `tokensIn` / `tokensOut` / `usd` | if `usd` is omitted, cost is **estimated** from a small model-price table (unknown models use $1 / $5 per 1M). The UI marks estimates. |
| `prompt` / `args` / `output` / `error` | shown in the detail pane |
| aliases | `trace_id`, `parent_id`, `tool_name`, `prompt_tokens` also work |

Parse warnings (missing timestamps, bad lines) show in the workbench, not only the CLI.

## Architecture

```mermaid
flowchart LR
  jsonl[JSONL file] --> parse[parse + cost]
  http[POST /api/v1/ingest] --> parse
  parse --> store[in-memory store]
  store --> ui[Next.js waterfall]
```

- `src/lib` — parse, nest, cost (unit tested, no React)
- `src/app` — UI + ingest API (request-time; shares the in-memory store)
- `src/cli.ts` — view a file, collect live spans, or parse

Local-only: ingest and `DELETE /api/v1/traces` have no auth. Do not expose the port.

## Tests

```bash
npm test
```

## License

MIT
