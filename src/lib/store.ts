import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseTraceText } from "./parse";
import { spanKey } from "./types";
import type { Span } from "./types";

export const SAMPLE_RELATIVE = "traces/sample-support-agent.jsonl";

export type TraceStore = {
  spans: Span[];
  source: string;
  warnings: string[];
};

const g = globalThis as typeof globalThis & { __agenttraceStore?: TraceStore };

function store(): TraceStore {
  if (!g.__agenttraceStore) {
    g.__agenttraceStore = { spans: [], source: "memory", warnings: [] };
  }
  return g.__agenttraceStore;
}

export function defaultTraceFile(): string {
  return (
    process.env.AGENTTRACE_FILE ??
    path.join(/* turbopackIgnore: true */ process.cwd(), SAMPLE_RELATIVE)
  );
}

export function loadFileIntoStore(filePath: string): TraceStore {
  const text = readFileSync(/* turbopackIgnore: true */ filePath, "utf8");
  const parsed = parseTraceText(text);
  return replaceStore(parsed.spans, filePath, parsed.warnings);
}

export function ingestSpans(
  spans: Span[],
  source = "ingest",
  warnings: string[] = [],
): TraceStore {
  const current = store();
  const byKey = new Map(current.spans.map((s) => [spanKey(s), s]));
  for (const span of spans) byKey.set(spanKey(span), span);
  current.spans = [...byKey.values()];
  current.source = source;
  current.warnings = warnings;
  return current;
}

export function replaceStore(
  spans: Span[] = [],
  source = "memory",
  warnings: string[] = [],
): TraceStore {
  const current = store();
  current.spans = spans;
  current.source = source;
  current.warnings = warnings;
  return current;
}

export function resetStore(
  spans: Span[] = [],
  source = "memory",
  warnings: string[] = [],
): TraceStore {
  return replaceStore(spans, source, warnings);
}

export function getStore(): TraceStore {
  return store();
}

export function ensureDefaultFile(filePath?: string): TraceStore {
  const current = store();
  if (current.spans.length > 0) return current;
  const target = filePath ?? defaultTraceFile();
  if (!existsSync(/* turbopackIgnore: true */ target)) return current;
  try {
    return loadFileIntoStore(target);
  } catch {
    return current;
  }
}
