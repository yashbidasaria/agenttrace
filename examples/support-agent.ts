/**
 * Tiny support agent. Wrap once with tracer.agent — the root span starts
 * when you call handleTicket(), and llm/tool spans nest automatically.
 *
 *   npx tsx examples/support-agent.ts
 *   AGENTTRACE_SINK=stdout npx tsx examples/support-agent.ts
 *   AGENTTRACE_SINK=http npx tsx examples/support-agent.ts
 *   npx tsx src/cli.ts traces/example-run.jsonl
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { batchSink, httpIngest, jsonlFile, stdoutSink, Tracer } from "../src/lib/trace";
import type { TraceSink } from "../src/lib/trace";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outFile = path.join(root, "traces/example-run.jsonl");

function chooseSink(): { sink: TraceSink; note: string } {
  const mode = (process.env.AGENTTRACE_SINK ?? "file").toLowerCase();
  if (mode === "stdout") return { sink: stdoutSink(), note: "stdout JSONL" };
  if (mode === "http") {
    const url = process.env.AGENTTRACE_INGEST ?? "http://127.0.0.1:3333/api/v1/ingest";
    return {
      sink: batchSink(httpIngest(url), { max: 16, intervalMs: 100 }),
      note: `batched POST ${url}`,
    };
  }
  return { sink: jsonlFile(outFile), note: outFile };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const { sink, note } = chooseSink();
  const tracer = new Tracer({
    traceId: `trc_support_${Date.now().toString(36)}`,
    sink,
  });

  const handleTicket = tracer.agent(async (ticket: string, question: string) => {
    const next = await tracer.llm(
      "plan",
      { model: "gpt-4.1", provider: "openai", prompt: `Triage: ${question}` },
      async (s) => {
        await sleep(80);
        s.set({ tokensIn: 842, tokensOut: 196, output: "Search docs, then fetch ticket 4812." });
        return "search_docs";
      },
    );

    if (next === "search_docs") {
      await tracer.tool("search_docs", { args: { query: "refund window enterprise plan", k: 4 } }, async (s) => {
        await tracer.retriever("embed_query", { model: "text-embedding-3-small" }, async (embed) => {
          await sleep(40);
          embed.set({ tokensIn: 28, tokensOut: 0 });
        });
        await sleep(40);
        s.set({ output: { hits: 4, top: "refunds.md#windows" } });
      });
    }

    await tracer.llm("reason", { model: "gpt-4.1", provider: "openai", prompt: "Given docs, decide next tool." }, async (s) => {
      await sleep(70);
      s.set({ tokensIn: 2104, tokensOut: 312, output: `Call get_ticket(${ticket}).` });
    });

    try {
      await tracer.tool("get_ticket", { args: { id: ticket } }, async () => {
        await sleep(30);
        throw new Error("upstream 429: rate limited");
      });
    } catch {
      await tracer.tool("get_ticket", { args: { id: ticket, retry: 1 } }, async (s) => {
        await sleep(40);
        s.set({ output: { id: ticket, plan: "enterprise", opened_at: "2026-12-12" } });
      });
    }

    const draft = await tracer.llm(
      "draft_reply",
      { model: "claude-sonnet-4.5", provider: "anthropic", prompt: "Draft a refund-policy reply." },
      async (s) => {
        await sleep(90);
        const text = "Enterprise refunds are 30 days from invoice.";
        s.set({ tokensIn: 3402, tokensOut: 518, output: text });
        return text;
      },
    );

    await tracer.tool("send_draft", { args: { ticket, visibility: "private" } }, async (s) => {
      await sleep(25);
      s.set({ output: { draft_id: "dr_9f2", preview: draft } });
    });
  });

  await handleTicket("4812", "What is the refund window on the enterprise plan?");
  await tracer.flush();
  console.log(`sink ${note}`);
  if ((process.env.AGENTTRACE_SINK ?? "file") === "file") {
    console.log(`npx tsx src/cli.ts ${path.relative(root, outFile)}`);
  }
}

void main();
