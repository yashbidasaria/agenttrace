import type { NestedSpan, Span, TraceSummary } from "./types";

export function nestSpans(spans: Span[]): NestedSpan[] {
  const byId = new Map<string, NestedSpan>();
  for (const span of spans) {
    byId.set(span.id, { ...span, children: [], depth: 0 });
  }

  const roots: NestedSpan[] = [];
  for (const node of byId.values()) {
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (parent && parent.id !== node.id) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const assignDepth = (node: NestedSpan, depth: number) => {
    node.depth = depth;
    node.children.sort((a, b) => a.startTime - b.startTime);
    for (const child of node.children) assignDepth(child, depth + 1);
  };
  roots.sort((a, b) => a.startTime - b.startTime);
  for (const root of roots) assignDepth(root, 0);
  return roots;
}

export function flattenNested(roots: NestedSpan[]): NestedSpan[] {
  const out: NestedSpan[] = [];
  const walk = (nodes: NestedSpan[]) => {
    for (const node of nodes) {
      out.push(node);
      walk(node.children);
    }
  };
  walk(roots);
  return out;
}

export function filterWithAncestors(
  rows: NestedSpan[],
  predicate: (row: NestedSpan) => boolean,
): NestedSpan[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const keep = new Set<string>();
  for (const row of rows) {
    if (!predicate(row)) continue;
    keep.add(row.id);
    let parentId = row.parentId;
    while (parentId) {
      keep.add(parentId);
      parentId = byId.get(parentId)?.parentId ?? null;
    }
  }
  return rows.filter((row) => keep.has(row.id));
}

export function summarizeTrace(traceId: string, spans: Span[]): TraceSummary {
  if (spans.length === 0) {
    return {
      traceId,
      name: traceId,
      spanCount: 0,
      startTime: 0,
      endTime: 0,
      durationMs: 0,
      tokensIn: 0,
      tokensOut: 0,
      usd: 0,
      errors: 0,
      models: [],
    };
  }
  const startTime = Math.min(...spans.map((s) => s.startTime));
  const endTime = Math.max(...spans.map((s) => s.endTime));
  const models = [
    ...new Set(spans.map((s) => s.attributes.model).filter((m): m is string => Boolean(m))),
  ];
  const root = spans.find((s) => !s.parentId) ?? spans[0];
  return {
    traceId,
    name: root?.name ?? traceId,
    spanCount: spans.length,
    startTime,
    endTime,
    durationMs: Math.max(0, endTime - startTime),
    tokensIn: spans.reduce((sum, s) => sum + (s.attributes.tokensIn ?? 0), 0),
    tokensOut: spans.reduce((sum, s) => sum + (s.attributes.tokensOut ?? 0), 0),
    usd: spans.reduce((sum, s) => sum + (s.attributes.usd ?? 0), 0),
    errors: spans.filter((s) => s.status === "error").length,
    models,
  };
}
