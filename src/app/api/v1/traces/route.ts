import { connection } from "next/server";
import { NextResponse } from "next/server";
import { nestSpans, summarizeTrace } from "@/lib/nest";
import { defaultTraceFile, ensureDefaultFile, resetStore } from "@/lib/store";

export async function GET() {
  await connection();
  const current = ensureDefaultFile(defaultTraceFile());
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
    warnings: current.warnings,
    spans: current.spans,
    traces,
    tree: first ? nestSpans(grouped[first] ?? []) : [],
  });
}

export async function DELETE() {
  await connection();
  resetStore([], "memory");
  return NextResponse.json({ ok: true });
}
