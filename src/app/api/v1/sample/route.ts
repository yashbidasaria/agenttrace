import { NextResponse } from "next/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseTraceText } from "@/lib/parse";
import { resetStore } from "@/lib/store";


export async function GET() {
  const filePath = path.join(process.cwd(), "traces/sample-support-agent.jsonl");
  const text = readFileSync(filePath, "utf8");
  const parsed = parseTraceText(text);
  resetStore(parsed.spans, "sample");
  return NextResponse.json({ source: "sample", spans: parsed.spans, warnings: parsed.warnings });
}
