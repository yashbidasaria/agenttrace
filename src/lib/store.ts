import { readFileSync } from "node:fs";
import { parseTraceText } from "./parse";
import type { Span } from "./types";

type Store = {
  spans: Span[];
  source: string;
};

const g = globalThis as typeof globalThis & { __agenttraceStore?: Store };

function store(): Store {
  if (!g.__agenttraceStore) {
    g.__agenttraceStore = { spans: [], source: "memory" };
  }
  return g.__agenttraceStore;
}

export function loadFileIntoStore(filePath: string): Store {
  const text = readFileSync(filePath, "utf8");
  const parsed = parseTraceText(text);
  const current = store();
  current.spans = parsed.spans;
  current.source = filePath;
  return current;
}

export function ingestSpans(spans: Span[], source = "ingest"): Store {
  const current = store();
  const byId = new Map(current.spans.map((s) => [s.id, s]));
  for (const span of spans) byId.set(span.id, span);
  current.spans = [...byId.values()];
  current.source = source;
  return current;
}

export function resetStore(spans: Span[] = [], source = "memory"): Store {
  const current = store();
  current.spans = spans;
  current.source = source;
  return current;
}

export function getStore(): Store {
  return store();
}

export function ensureDefaultFile(filePath?: string): Store {
  const current = store();
  if (current.spans.length > 0) return current;
  if (filePath) return loadFileIntoStore(filePath);
  return current;
}
