import { readFileSync } from "node:fs";
import path from "node:path";
import { TraceWorkbench } from "@/components/TraceWorkbench";
import { parseTraceText } from "@/lib/parse";
import type { Span } from "@/lib/types";

export default function Home() {
  const file =
    process.env.AGENTTRACE_FILE ?? path.join(process.cwd(), "traces/sample-support-agent.jsonl");
  let initialSpans: Span[] = [];
  let initialSource = "sample";
  try {
    const parsed = parseTraceText(readFileSync(/* turbopackIgnore: true */ file, "utf8"));
    initialSpans = parsed.spans;
    initialSource = file;
  } catch {
    initialSpans = [];
    initialSource = "empty";
  }
  return <TraceWorkbench initialSpans={initialSpans} initialSource={initialSource} />;
}
