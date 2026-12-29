# Agenttrace

Waterfall traces for tool-using agents. Inspect model calls, tool args, retries, tokens, and cost from a JSONL file — or live-ingest over HTTP. No LangSmith account.

![status](https://img.shields.io/badge/status-v0.1-cyan) ![license](https://img.shields.io/badge/license-MIT-lightgrey)

## Why this exists

Agent runs fail in the gaps between "the model said" and "the tool did." Agenttrace is a local, open-source viewer for that gap: a nested waterfall you can `npx` against a file, with a tiny collector for live runs.

## Quick start

```bash
git clone https://github.com/yashbidasaria/agenttrace
cd agenttrace
nvm use 24   # or Node 24+
npm install
npm test
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The sample support-agent trace loads automatically.

```bash
npx tsx src/cli.ts view traces/sample-support-agent.jsonl --port 3333
# POST live spans:
# curl -X POST http://127.0.0.1:3333/api/v1/ingest --data-binary @run.jsonl
```

## Span format (JSONL)

One JSON object per line:

```json
{"id":"sp_llm","traceId":"trc_1","parentId":"sp_run","name":"llm.plan","kind":"llm","startTime":1735488000120,"endTime":1735488001400,"status":"ok","model":"gpt-4.1","tokensIn":842,"tokensOut":196}
```

| field | notes |
| --- | --- |
| `kind` | `agent` \| `llm` \| `tool` \| `chain` \| `retriever` \| `embedding` |
| `startTime` / `endTime` | epoch ms or ISO-8601 |
| `tokensIn` / `tokensOut` / `usd` | if `usd` is omitted, cost is estimated from the model |
| `args` / `output` / `error` | shown in the detail pane |
| aliases | `trace_id`, `parent_id`, `tool_name`, `prompt_tokens` also work |

## Architecture

```mermaid
flowchart LR
  jsonl[JSONL file] --> parse[parse + cost]
  http[POST /api/v1/ingest] --> parse
  parse --> store[in-memory store]
  store --> ui[Next.js waterfall]
```

- `src/lib` — parse, nest, cost (unit tested, no React)
- `src/app` — UI + ingest API
- `src/cli.ts` — `view` / `collect` / `parse`

## Tests

```bash
npm test
```

## License

MIT
