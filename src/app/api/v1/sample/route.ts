import { connection } from "next/server";
import { NextResponse } from "next/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseTraceText } from "@/lib/parse";
import { SAMPLE_RELATIVE, resetStore } from "@/lib/store";

export async function GET() {
  await connection();
  const filePath = path.join(/* turbopackIgnore: true */ process.cwd(), SAMPLE_RELATIVE);
  try {
    const text = readFileSync(/* turbopackIgnore: true */ filePath, "utf8");
    const parsed = parseTraceText(text);
    resetStore(parsed.spans, "sample", parsed.warnings);
    return NextResponse.json({
      source: "sample",
      spans: parsed.spans,
      warnings: parsed.warnings,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "failed to read sample";
    return NextResponse.json({ error: message, spans: [], warnings: [message] }, { status: 500 });
  }
}
