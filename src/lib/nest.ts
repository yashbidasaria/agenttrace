import type { NestedSpan, Span, TraceSummary } from "./types";
export { spanKey } from "./types";

function normalizedParentId(span: Pick<Span, "id" | "parentId">): string | null {
  if (!span.parentId || span.parentId === span.id) return null;
  return span.parentId;
}

function parentWouldCycle(
  nodeId: string,
  parent: NestedSpan,
  byId: Map<string, NestedSpan>,
): boolean {
  const seen = new Set<string>();
  let cur: NestedSpan | undefined = parent;
  while (cur) {
    if (cur.id === nodeId) return true;
    if (seen.has(cur.id)) return true;
    seen.add(cur.id);
    const nextId = normalizedParentId(cur);
    cur = nextId ? byId.get(nextId) : undefined;
  }
  return false;
}

export function nestSpans(spans: Span[]): NestedSpan[] {
  const byId = new Map<string, NestedSpan>();
  for (const span of spans) {
    byId.set(span.id, {
      ...span,
      parentId: normalizedParentId(span),
      children: [],
      depth: 0,
    });
  }

  const roots: NestedSpan[] = [];
  for (const node of byId.values()) {
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (parent && !parentWouldCycle(node.id, parent, byId)) {
      parent.children.push(node);
    } else {
      if (parent) node.parentId = null;
      roots.push(node);
    }
  }

  const assignDepth = (node: NestedSpan, depth: number, stack: Set<string>) => {
    if (stack.has(node.id)) return;
    node.depth = depth;
    node.children.sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id));
    stack.add(node.id);
    for (const child of node.children) assignDepth(child, depth + 1, stack);
    stack.delete(node.id);
  };
  roots.sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id));
  for (const root of roots) assignDepth(root, 0, new Set());
  return roots;
}

export function flattenNested(roots: NestedSpan[]): NestedSpan[] {
  const out: NestedSpan[] = [];
  const walk = (nodes: NestedSpan[], stack: Set<string>) => {
    for (const node of nodes) {
      if (stack.has(node.id)) continue;
      out.push(node);
      stack.add(node.id);
      walk(node.children, stack);
      stack.delete(node.id);
    }
  };
  walk(roots, new Set());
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
    const seen = new Set<string>([row.id]);
    let parentId = normalizedParentId(row);
    while (parentId) {
      if (seen.has(parentId)) break;
      seen.add(parentId);
      keep.add(parentId);
      const parent = byId.get(parentId);
      parentId = parent ? normalizedParentId(parent) : null;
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
