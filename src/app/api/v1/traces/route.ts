import { NextResponse } from "next/server";
import path from "node:path";
import { ensureDefaultFile, getStore } from "@/lib/store";
import { nestSpans, summarizeTrace } from "@/lib/nest";


function defaultFile() {
  return process.env.AGENTTRACE_FILE ?? path.join(process.cwd(), "traces/sample-support-agent.jsonl");
}

export async function GET() {
  const current = ensureDefaultFile(defaultFile());
  const traces: Record<string, ReturnType<typeof summarizeTrace>> = {};
  const grouped: Record<string, typeof current.spans> = {};
  for (const span of current.spans) {
    grouped[span.traceId] ??= [];
    grouped[span.traceId].push(span);
  }
  for (const [id, spans] of Object.entries(grouped)) {
    traces[id] = summarizeTrace(id, spans);
  }
  const first = current.spans[0]?.traceId;
  return NextResponse.json({
    source: current.source,
    spans: current.spans,
    traces,
    tree: first ? nestSpans(grouped[first] ?? []) : [],
  });
}

export async function DELETE() {
  const current = getStore();
  current.spans = [];
  current.source = "memory";
  return NextResponse.json({ ok: true });
}
