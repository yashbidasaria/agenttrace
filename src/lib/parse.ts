import { estimateUsd } from "./cost";
import { SPAN_KINDS, type ParsedTraceFile, type Span, type SpanKind, type SpanStatus } from "./types";

const KIND_SET = new Set<string>(SPAN_KINDS);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asId(value: unknown): string | undefined {
  if (typeof value === "string" && value.length > 0) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "bigint") return String(value);
  return undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

export function parseTime(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value > 1e11) return Math.round(value);
    if (value > 1e9) return Math.round(value * 1000);
    return Math.round(value);
  }
  if (typeof value === "string") {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
    const n = Number(value);
    if (Number.isFinite(n)) return parseTime(n);
  }
  return undefined;
}

function parseKind(value: unknown): SpanKind {
  const raw = asString(value)?.toLowerCase();
  if (raw && KIND_SET.has(raw)) return raw as SpanKind;
  if (raw === "generation" || raw === "chat") return "llm";
  if (raw === "function" || raw === "tool_call") return "tool";
  if (raw === "retrieval") return "retriever";
  if (raw === "embed") return "embedding";
  return "chain";
}

function parseStatus(value: unknown, error?: string): SpanStatus {
  const raw = asString(value)?.toLowerCase();
  if (raw === "ok" || raw === "success" || raw === "completed") return "ok";
  if (raw === "error" || raw === "failed" || raw === "fail") return "error";
  if (error) return "error";
  return "unset";
}

function hashText(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function first(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (key in record && record[key] !== undefined && record[key] !== null) {
      return record[key];
    }
  }
  return undefined;
}

function stringifyPrompt(value: unknown): string | undefined {
  if (typeof value === "string" && value.length > 0) return value;
  if (value === undefined || value === null) return undefined;
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

export function normalizeSpan(raw: unknown, index: number, warnings: string[]): Span | null {
  const record = asRecord(raw);
  if (!record) {
    warnings.push(`span ${index} is not an object`);
    return null;
  }

  const nestedAttrs = asRecord(record.attributes) ?? asRecord(record.attrs) ?? {};
  const merged: Record<string, unknown> = { ...nestedAttrs, ...record };
  const id = asId(first(record, ["id", "spanId", "span_id", "run_id"])) ?? `span_${index}`;
  const traceId = asId(first(record, ["traceId", "trace_id", "trace"])) ?? "trace_default";
  const parentRaw = first(record, ["parentId", "parent_id", "parent"]);
  const parentId = asId(parentRaw) ?? null;
  const name = asString(first(record, ["name", "span_name"])) ?? id;
  const kind = parseKind(first(record, ["kind", "type", "span_kind"]));
  const error = asString(first(merged, ["error"]));
  const status = parseStatus(first(record, ["status"]), error);

  let startTime = parseTime(first(record, ["startTime", "start_time", "start", "started_at", "ts"]));
  let endTime = parseTime(first(record, ["endTime", "end_time", "end", "ended_at", "finished_at"]));
  const duration = asNumber(first(record, ["durationMs", "duration_ms", "duration"]));
  if (startTime === undefined && endTime !== undefined && duration !== undefined) {
    startTime = endTime - duration;
  }
  if (endTime === undefined && startTime !== undefined && duration !== undefined) {
    endTime = startTime + duration;
  }
  if (startTime === undefined) {
    warnings.push(`span ${id} missing startTime; defaulting to 0`);
    startTime = 0;
  }
  if (endTime === undefined) {
    warnings.push(`span ${id} missing endTime; defaulting to startTime`);
    endTime = startTime;
  }
  if (endTime < startTime) {
    warnings.push(`span ${id} endTime before startTime; swapping`);
    const tmp = startTime;
    startTime = endTime;
    endTime = tmp;
  }

  const tokensIn = asNumber(first(merged, ["tokensIn", "tokens_in", "input_tokens", "prompt_tokens"]));
  const tokensOut = asNumber(first(merged, ["tokensOut", "tokens_out", "output_tokens", "completion_tokens"]));
  const model = asString(first(merged, ["model"]));
  const cost = estimateUsd({
    model,
    tokensIn,
    tokensOut,
    usd: asNumber(first(merged, ["usd", "cost", "cost_usd"])),
  });

  const prompt = first(merged, ["prompt", "input"]);
  const response = first(merged, ["response", "completion"]);
  const promptText = stringifyPrompt(prompt);
  const responseText = typeof response === "string" ? response : undefined;

  return {
    id,
    traceId,
    parentId: parentId === id ? null : parentId,
    name,
    kind,
    startTime,
    endTime,
    status,
    attributes: {
      model,
      provider: asString(first(merged, ["provider"])),
      tokensIn,
      tokensOut,
      usd: cost.usd,
      usdApproximate: cost.approximate,
      toolName: asString(first(merged, ["toolName", "tool_name", "tool"])),
      args: nestedAttrs.args ?? record.args,
      output: nestedAttrs.output ?? record.output ?? response,
      prompt: nestedAttrs.prompt ?? record.prompt ?? prompt,
      error,
      promptHash: asString(first(merged, ["promptHash", "prompt_hash"])) ?? hashText(promptText),
      responseHash:
        asString(first(merged, ["responseHash", "response_hash"])) ?? hashText(responseText),
    },
  };
}

function extractSpanList(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed;
  const record = asRecord(parsed);
  if (!record) return [parsed];
  if (Array.isArray(record.spans)) return record.spans;
  if (Array.isArray(record.events)) return record.events;
  return [record];
}

export function parseTraceText(text: string): ParsedTraceFile {
  const warnings: string[] = [];
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (!trimmed) {
    return { traces: {}, spans: [], warnings: ["empty input"] };
  }

  const rawItems: unknown[] = [];
  const tryJson = trimmed.startsWith("[") || trimmed.startsWith("{");
  if (tryJson) {
    try {
      rawItems.push(...extractSpanList(JSON.parse(trimmed)));
    } catch {
      parseJsonl(trimmed, rawItems, warnings);
    }
  } else {
    parseJsonl(trimmed, rawItems, warnings);
  }

  const spans: Span[] = [];
  rawItems.forEach((item, index) => {
    const span = normalizeSpan(item, index, warnings);
    if (span) spans.push(span);
  });

  const traces: Record<string, Span[]> = {};
  for (const span of spans) {
    traces[span.traceId] ??= [];
    traces[span.traceId].push(span);
  }
  for (const list of Object.values(traces)) {
    list.sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id));
  }

  return { traces, spans, warnings };
}

function parseJsonl(trimmed: string, rawItems: unknown[], warnings: string[]) {
  for (const [i, line] of trimmed.split(/\r?\n/).entries()) {
    const slice = line.trim();
    if (!slice) continue;
    try {
      rawItems.push(JSON.parse(slice));
    } catch {
      warnings.push(`line ${i + 1} is not valid JSON`);
    }
  }
}
