export const SPAN_KINDS = [
  "agent",
  "llm",
  "tool",
  "chain",
  "retriever",
  "embedding",
] as const;

export type SpanKind = (typeof SPAN_KINDS)[number];
export type SpanStatus = "ok" | "error" | "unset";

export type SpanAttributes = {
  model?: string;
  provider?: string;
  tokensIn?: number;
  tokensOut?: number;
  usd?: number;
  toolName?: string;
  args?: unknown;
  output?: unknown;
  error?: string;
  promptHash?: string;
  responseHash?: string;
};

export type Span = {
  id: string;
  traceId: string;
  parentId: string | null;
  name: string;
  kind: SpanKind;
  startTime: number;
  endTime: number;
  status: SpanStatus;
  attributes: SpanAttributes;
};

export type NestedSpan = Span & {
  children: NestedSpan[];
  depth: number;
};

export type TraceSummary = {
  traceId: string;
  name: string;
  spanCount: number;
  startTime: number;
  endTime: number;
  durationMs: number;
  tokensIn: number;
  tokensOut: number;
  usd: number;
  errors: number;
  models: string[];
};

export type ParsedTraceFile = {
  traces: Record<string, Span[]>;
  spans: Span[];
  warnings: string[];
};
