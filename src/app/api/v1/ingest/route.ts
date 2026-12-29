import { connection } from "next/server";
import { NextResponse } from "next/server";
import { ingestSpans, replaceStore } from "@/lib/store";
import { parseTraceText } from "@/lib/parse";

export async function POST(request: Request) {
  await connection();
  const replace = new URL(request.url).searchParams.get("replace") === "1";
  const text = await request.text();
  if (!text.trim()) {
    return NextResponse.json({ error: "empty body" }, { status: 400 });
  }
  const parsed = parseTraceText(text);
  if (parsed.spans.length === 0) {
    return NextResponse.json(
      { error: "no spans parsed", warnings: parsed.warnings },
      { status: 400 },
    );
  }
  const current = replace
    ? replaceStore(parsed.spans, "http", parsed.warnings)
    : ingestSpans(parsed.spans, "http", parsed.warnings);
  return NextResponse.json({
    ingested: parsed.spans.length,
    replaced: replace,
    source: current.source,
    warnings: parsed.warnings,
    traces: Object.keys(parsed.traces),
    spans: current.spans,
  });
}
