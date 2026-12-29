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

## Instrument an agent

JSONL **files** are for local demos. In production, emit spans through a `TraceSink` — stdout or batched HTTP, not a sync append per span.

```bash
npx tsx examples/support-agent.ts                         # file (demo)
AGENTTRACE_SINK=stdout npx tsx examples/support-agent.ts  # prod-shaped logs
npx tsx src/cli.ts traces/example-run.jsonl
```

```ts
import { stdoutSink, Tracer } from "./src/lib";

const tracer = new Tracer({ traceId: "trc_1", sink: stdoutSink() });

const handleTicket = tracer.agent(async (question: string) => {
  await tracer.llm("plan", { model: "gpt-4.1", prompt: question }, async (s) => {
    const reply = await llm.chat(...);
    s.set({ tokensIn: reply.tokensIn, tokensOut: reply.tokensOut, output: reply.text });
  });
  await tracer.tool("search_docs", { args: { query: "refunds" } }, async (s) => {
    s.set({ output: await search("refunds") });
  });
});

await handleTicket("What is the refund window?"); // starts agent.run, nests llm/tool
await tracer.flush();
```

`tracer.agent(fn)` is the setup. The root span starts when you **call** the wrapped function. `tracer.llm` / `tracer.tool` pick up the parent from async context — you do not pass `run` around. Names are qualified (`plan` → `llm.plan`).

### Sinks (what to use instead of files)

| Sink | I/O | Use when |
| --- | --- | --- |
| `stdoutSink()` | one write to stdout | **Production default.** Your log pipeline (CloudWatch, Loki, Datadog, Vector) already ships JSON lines. |
| `batchSink(httpIngest(url))` | one HTTP POST per batch | A collector or `agenttrace collect` is running. Batches so you do not POST every span. |
| `memorySink()` | none | Tests, short CLI jobs, then flush once. |
| `jsonlFile(path)` | async append | Local replay only. |
| custom `{ write }` | yours | OTLP, Redis/NATS/Kafka, SQLite — see below. Not built in. |

Do **not** `appendFileSync` per span in prod. If you need a file at all, wrap `jsonlFile` in `batchSink` and `flush()` on shutdown.

### Plug in yourself (`{ write }`)

`Tracer` only needs a sink. Anything with `write(record)` works; wrap it in `batchSink` if the backend is remote.

```ts
import type { TraceSink } from "./src/lib";

const sink: TraceSink = {
  async write(record) {
    // send `record` wherever you already store telemetry
  },
};
```

These are the usual backends. Agenttrace does **not** ship clients for them — you wire the one you already run.

**OTLP/HTTP → Grafana Tempo, Honeycomb, Jaeger**

Map each Agenttrace record to an OTLP span and POST `/v1/traces`. Our `id` / `traceId` / `parentId` are strings (`sp_plan`, `trc_1`); OTLP wants 16-byte (span) and 32-byte (trace) hex, so hash the strings (e.g. SHA-256, take 16/32 hex chars) and keep the original ids in attributes (`agenttrace.id`). `startTime`/`endTime` are epoch ms → Unix nano (`ms * 1e6`). Put `kind`, `model`, `tokensIn` / `tokensOut` on span attributes. Wrap with `batchSink` so you do not POST every span.

**Redis Stream / NATS / Kafka**

If you already have a bus, `XADD` / `publish` / `send` the JSON record (or a batch from `writeMany`). Consumers can write to Agenttrace ingest, object storage, or a warehouse. Use this when traces must fan out to more than one system.

**SQLite**

Only if you need a **local, queryable** store and no collector. One row per span (`trace_id`, `id`, `parent_id`, `name`, `kind`, `start_ms`, `end_ms`, `payload JSON`). Better than JSONL files for `SELECT` / cost rollups on a single box; still not a substitute for stdout or OTLP in a real fleet.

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
  agent[agent Tracer] --> sink[sink]
  sink --> stdout[stdout logs]
  sink --> http[batched HTTP ingest]
  sink --> file[JSONL file demo]
  stdout --> parse[parse + cost]
  http --> parse
  file --> parse
  parse --> store[in-memory store]
  store --> ui[Next.js waterfall]
```

- `src/lib` — parse, nest, cost, `Tracer` (unit tested, no React)
- `examples/support-agent.ts` — fake support agent that writes `traces/example-run.jsonl`
- `src/app` — UI + ingest API (request-time; shares the in-memory store)
- `src/cli.ts` — view a file, collect live spans, or parse

Local-only: ingest and `DELETE /api/v1/traces` have no auth. Do not expose the port.

## Tests

```bash
npm test
```

## License

MIT
