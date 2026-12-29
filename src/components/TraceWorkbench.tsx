"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatDuration, formatTokens, formatUsd } from "@/lib/cost";
import { filterWithAncestors, flattenNested, nestSpans, summarizeTrace } from "@/lib/nest";
import { parseTraceText } from "@/lib/parse";
import { spanKey } from "@/lib/types";
import type { NestedSpan, Span, TraceSummary } from "@/lib/types";

const KIND_CLASS: Record<string, string> = {
  agent: "bg-violet-500",
  llm: "bg-cyan-400",
  tool: "bg-amber-400",
  chain: "bg-zinc-400",
  retriever: "bg-emerald-400",
  embedding: "bg-sky-400",
};

const KIND_TEXT: Record<string, string> = {
  agent: "text-violet-300",
  llm: "text-cyan-300",
  tool: "text-amber-300",
  chain: "text-zinc-300",
  retriever: "text-emerald-300",
  embedding: "text-sky-300",
};

type Filter = "all" | "llm" | "tool" | "error";

export function TraceWorkbench({
  initialSpans = [],
  initialSource = "sample",
  initialWarnings = [],
  initialLive = true,
}: {
  initialSpans?: Span[];
  initialSource?: string;
  initialWarnings?: string[];
  initialLive?: boolean;
}) {
  const [spans, setSpans] = useState<Span[]>(initialSpans);
  const [source, setSource] = useState(initialSource);
  const [warnings, setWarnings] = useState<string[]>(initialWarnings);
  const [selectedKey, setSelectedKey] = useState<string | null>(
    initialSpans[0] ? spanKey(initialSpans[0]) : null,
  );
  const [activeTraceId, setActiveTraceId] = useState<string | null>(initialSpans[0]?.traceId ?? null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [live, setLive] = useState(initialLive);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const applySpans = useCallback(
    (next: Span[], nextSource: string, nextWarnings: string[] | undefined, preserve: boolean) => {
      setSpans(next);
      setSource(nextSource);
      setWarnings(nextWarnings ?? []);
      setSelectedKey((prev) => {
        if (preserve && prev && next.some((s) => spanKey(s) === prev)) return prev;
        return next[0] ? spanKey(next[0]) : null;
      });
      setActiveTraceId((prev) => {
        if (preserve && prev && next.some((s) => s.traceId === prev)) return prev;
        return next[0]?.traceId ?? null;
      });
      setError(next.length ? null : "No spans in this file.");
    },
    [],
  );

  const loadFromServer = useCallback(
    async (preserve: boolean) => {
      try {
        const res = await fetch("/api/v1/traces", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { spans: Span[]; source: string; warnings?: string[] };
        applySpans(data.spans ?? [], data.source ?? "server", data.warnings, preserve);
      } catch (err) {
        setError(err instanceof Error ? err.message : "failed to load traces");
      }
    },
    [applySpans],
  );

  useEffect(() => {
    if (!live) return;
    const tick = () => {
      void loadFromServer(true);
    };
    const immediate = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 1500);
    return () => {
      window.clearTimeout(immediate);
      window.clearInterval(id);
    };
  }, [live, loadFromServer]);

  const traces = useMemo(() => {
    const grouped: Record<string, Span[]> = {};
    for (const span of spans) {
      grouped[span.traceId] ??= [];
      grouped[span.traceId].push(span);
    }
    return Object.entries(grouped).map(([id, list]) => summarizeTrace(id, list));
  }, [spans]);

  const selectedTraceId =
    activeTraceId && traces.some((t) => t.traceId === activeTraceId)
      ? activeTraceId
      : traces[0]?.traceId;
  const activeSpans = useMemo(
    () => spans.filter((s) => s.traceId === selectedTraceId),
    [spans, selectedTraceId],
  );
  const summary: TraceSummary | undefined = traces.find((t) => t.traceId === selectedTraceId) ?? traces[0];
  const rows = useMemo(() => flattenNested(nestSpans(activeSpans)), [activeSpans]);
  const visible = useMemo(() => {
    return filterWithAncestors(rows, (row) => {
      if (filter === "llm" && row.kind !== "llm") return false;
      if (filter === "tool" && row.kind !== "tool") return false;
      if (filter === "error" && row.status !== "error") return false;
      if (query) {
        const blob = `${row.name} ${row.kind} ${row.attributes.model ?? ""} ${row.attributes.toolName ?? ""}`.toLowerCase();
        if (!blob.includes(query.toLowerCase())) return false;
      }
      return true;
    });
  }, [rows, filter, query]);

  const selected: NestedSpan | Span | undefined =
    rows.find((r) => spanKey(r) === selectedKey) ??
    activeSpans.find((s) => spanKey(s) === selectedKey);

  const t0 = summary?.startTime ?? 0;
  const total = Math.max(1, summary?.durationMs ?? 1);

  async function pushFile(text: string, name: string) {
    const parsed = parseTraceText(text);
    try {
      const res = await fetch("/api/v1/ingest?replace=1", {
        method: "POST",
        headers: { "content-type": "application/jsonl" },
        body: text,
      });
      if (res.ok) {
        const data = (await res.json()) as { spans: Span[]; source: string; warnings?: string[] };
        applySpans(data.spans ?? parsed.spans, data.source ?? name, data.warnings ?? parsed.warnings, false);
        return;
      }
    } catch {
      /* fall through to local parse */
    }
    applySpans(parsed.spans, name, parsed.warnings, false);
  }

  async function onFile(file: File) {
    const text = await file.text();
    await pushFile(text, file.name);
  }

  async function onSample() {
    try {
      const res = await fetch("/api/v1/sample", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { spans: Span[]; source: string; warnings?: string[] };
      applySpans(data.spans ?? [], data.source ?? "sample", data.warnings, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed to load sample");
    }
  }

  return (
    <div
      className="flex min-h-full flex-1 flex-col bg-[#07080c] text-zinc-100"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer.files[0];
        if (file) void onFile(file);
      }}
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-white/10 px-5 py-3">
        <div className="mr-2">
          <p className="font-mono text-sm tracking-widest text-cyan-300">AGENTTRACE</p>
          <p className="text-xs text-zinc-500">LLM + tool waterfall · no vendor lock-in</p>
        </div>
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <Stat label="spans" value={String(summary?.spanCount ?? 0)} />
          <Stat label="duration" value={summary ? formatDuration(summary.durationMs) : "—"} />
          <Stat
            label="tokens"
            value={summary ? `${formatTokens(summary.tokensIn)} → ${formatTokens(summary.tokensOut)}` : "—"}
          />
          <Stat label="cost" value={summary ? `~${formatUsd(summary.usd)}` : "—"} />
          <Stat label="errors" value={String(summary?.errors ?? 0)} warn={(summary?.errors ?? 0) > 0} />
        </div>
        <div className="flex items-center gap-2">
          <button className="btn" onClick={() => void onSample()}>
            Sample
          </button>
          <label className="btn cursor-pointer">
            Open JSONL
            <input
              type="file"
              accept=".jsonl,.json,.txt"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void onFile(file);
              }}
            />
          </label>
          <button
            className={`btn ${live ? "border-cyan-400/60 text-cyan-300" : ""}`}
            onClick={() => setLive((v) => !v)}
          >
            {live ? "Live on" : "Live off"}
          </button>
        </div>
      </header>

      <div className="flex items-center gap-3 border-b border-white/10 px-5 py-2 text-xs text-zinc-400">
        <span className="truncate font-mono">source {source}</span>
        {traces.length > 1 ? (
          <select
            className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-zinc-200"
            value={selectedTraceId ?? ""}
            onChange={(e) => setActiveTraceId(e.target.value)}
          >
            {traces.map((t) => (
              <option key={t.traceId} value={t.traceId}>
                {t.name} ({t.spanCount})
              </option>
            ))}
          </select>
        ) : null}
        <span className="hidden font-mono text-[11px] text-zinc-600 sm:inline">
          POST /api/v1/ingest
        </span>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="filter name, model, tool…"
          className="ml-auto w-56 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-zinc-200 outline-none focus:border-cyan-400/50"
        />
        {(["all", "llm", "tool", "error"] as Filter[]).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded-full px-2 py-0.5 ${filter === f ? "bg-white/10 text-white" : "text-zinc-500"}`}
          >
            {f}
          </button>
        ))}
      </div>

      {error ? <p className="px-5 py-2 text-sm text-rose-300">{error}</p> : null}
      {warnings.length ? (
        <p className="px-5 py-2 text-xs text-amber-300/90">
          {warnings.slice(0, 4).join(" · ")}
          {warnings.length > 4 ? ` · +${warnings.length - 4} more` : ""}
        </p>
      ) : null}

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[1fr_360px]">
        <div className="min-h-0 overflow-auto p-4">
          <div className="mb-2 flex text-[10px] uppercase tracking-wider text-zinc-600">
            <span className="w-72 shrink-0">span</span>
            <span className="flex-1">time →</span>
          </div>
          <ul className="space-y-1">
            {visible.map((row) => {
              const left = ((row.startTime - t0) / total) * 100;
              const width = Math.max(0.6, ((row.endTime - row.startTime) / total) * 100);
              const active = spanKey(row) === selectedKey;
              return (
                <li key={spanKey(row)}>
                  <button
                    onClick={() => setSelectedKey(spanKey(row))}
                    className={`flex w-full items-center gap-2 rounded-md px-1 py-1 text-left ${
                      active ? "bg-white/8" : "hover:bg-white/4"
                    }`}
                  >
                    <span
                      className="w-72 shrink-0 truncate font-mono text-xs"
                      style={{ paddingLeft: row.depth * 12 }}
                      title={row.name}
                    >
                      <span className={`mr-2 text-[10px] uppercase ${KIND_TEXT[row.kind] ?? "text-zinc-400"}`}>
                        {row.kind}
                      </span>
                      {row.name}
                    </span>
                    <span className="relative h-5 flex-1 rounded-sm bg-white/5">
                      <span
                        className={`absolute top-0.5 h-4 rounded-sm ${KIND_CLASS[row.kind] ?? "bg-zinc-400"} ${
                          row.status === "error" ? "ring-1 ring-rose-400" : ""
                        }`}
                        style={{ left: `${left}%`, width: `${width}%`, opacity: 0.9 }}
                      />
                    </span>
                    <span className="w-16 shrink-0 text-right font-mono text-[11px] text-zinc-500">
                      {formatDuration(row.endTime - row.startTime)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <aside className="border-t border-white/10 lg:border-l lg:border-t-0">
          <SpanDetail span={selected} />
        </aside>
      </div>

      {dragging ? (
        <div className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center bg-cyan-500/10 text-lg text-cyan-100">
          Drop JSONL to inspect
        </div>
      ) : null}
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="rounded-md border border-white/10 bg-white/5 px-2 py-1">
      <div className="text-[10px] uppercase tracking-wider text-zinc-500">{label}</div>
      <div className={`font-mono text-sm ${warn ? "text-rose-300" : "text-zinc-100"}`}>{value}</div>
    </div>
  );
}

function statusClass(status: Span["status"]): string {
  if (status === "error") return "text-rose-300";
  if (status === "ok") return "text-emerald-300";
  return "text-zinc-400";
}

function SpanDetail({ span }: { span?: Span }) {
  if (!span) {
    return <div className="p-5 text-sm text-zinc-500">Select a span.</div>;
  }
  const attrs = span.attributes;
  return (
    <div className="h-full overflow-auto p-5">
      <p className={`text-[10px] uppercase tracking-widest ${KIND_TEXT[span.kind]}`}>{span.kind}</p>
      <h2 className="mt-1 font-mono text-lg">{span.name}</h2>
      <p className="mt-1 font-mono text-xs text-zinc-500">{span.id}</p>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm">
        <dt className="text-zinc-500">status</dt>
        <dd className={statusClass(span.status)}>{span.status}</dd>
        <dt className="text-zinc-500">duration</dt>
        <dd className="font-mono">{formatDuration(span.endTime - span.startTime)}</dd>
        {attrs.model ? (
          <>
            <dt className="text-zinc-500">model</dt>
            <dd className="font-mono">{attrs.model}</dd>
          </>
        ) : null}
        {attrs.toolName ? (
          <>
            <dt className="text-zinc-500">tool</dt>
            <dd className="font-mono">{attrs.toolName}</dd>
          </>
        ) : null}
        <dt className="text-zinc-500">tokens</dt>
        <dd className="font-mono">
          {formatTokens(attrs.tokensIn ?? 0)} in / {formatTokens(attrs.tokensOut ?? 0)} out
        </dd>
        <dt className="text-zinc-500">usd</dt>
        <dd className="font-mono">
          {attrs.usdApproximate ? "~" : ""}
          {formatUsd(attrs.usd ?? 0)}
          {attrs.usdApproximate ? " est." : ""}
        </dd>
      </dl>
      {attrs.error ? (
        <pre className="mt-4 overflow-auto rounded-md bg-rose-950/50 p-3 text-xs text-rose-200">{attrs.error}</pre>
      ) : null}
      {attrs.prompt !== undefined ? <JsonBlock title="prompt" value={attrs.prompt} /> : null}
      {attrs.args !== undefined ? <JsonBlock title="args" value={attrs.args} /> : null}
      {attrs.output !== undefined ? <JsonBlock title="output" value={attrs.output} /> : null}
    </div>
  );
}

function JsonBlock({ title, value }: { title: string; value: unknown }) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return (
    <div className="mt-4">
      <p className="text-[10px] uppercase tracking-widest text-zinc-500">{title}</p>
      <pre className="mt-1 overflow-auto rounded-md bg-black/40 p-3 font-mono text-xs text-zinc-300">{text}</pre>
    </div>
  );
}
