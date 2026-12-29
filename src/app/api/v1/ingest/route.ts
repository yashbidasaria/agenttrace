import { NextResponse } from "next/server";
import { parseTraceText } from "@/lib/parse";
import { ingestSpans } from "@/lib/store";


export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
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
  ingestSpans(parsed.spans, contentType.includes("json") ? "http" : "http");
  return NextResponse.json({
    ingested: parsed.spans.length,
    warnings: parsed.warnings,
    traces: Object.keys(parsed.traces),
  });
}
