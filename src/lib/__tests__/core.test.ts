import { beforeEach, describe, expect, it } from "vitest";
import { estimateUsd, formatUsd, rateForModel } from "../cost";
import { filterWithAncestors, flattenNested, nestSpans, summarizeTrace } from "../nest";
import { parseTime, parseTraceText } from "../parse";
import { ingestSpans, resetStore } from "../store";
import { spanKey } from "../types";

const sample = `
{"id":"root","traceId":"t1","parentId":null,"name":"agent.run","kind":"agent","startTime":1000,"endTime":5000,"status":"ok"}
{"id":"llm","traceId":"t1","parentId":"root","name":"llm.call","kind":"llm","startTime":1100,"endTime":2000,"status":"ok","model":"gpt-4.1","tokensIn":1000,"tokensOut":100}
{"id":"tool","traceId":"t1","parentId":"root","name":"tool.search","kind":"tool","startTime":2100,"endTime":2500,"status":"error","error":"timeout","toolName":"search"}
`.trim();

describe("parseTraceText", () => {
  it("parses JSONL and fills cost", () => {
    const parsed = parseTraceText(sample);
    expect(parsed.spans).toHaveLength(3);
    expect(parsed.traces.t1).toHaveLength(3);
    const llm = parsed.spans.find((s) => s.id === "llm");
    expect(llm?.attributes.usd).toBeGreaterThan(0);
    expect(llm?.attributes.usdApproximate).toBe(true);
    expect(llm?.attributes.model).toBe("gpt-4.1");
  });

  it("parses a JSON array", () => {
    const parsed = parseTraceText(
      JSON.stringify([{ id: "a", traceId: "t", name: "n", kind: "llm", startTime: 1, endTime: 2 }]),
    );
    expect(parsed.spans[0]?.id).toBe("a");
  });

  it("records invalid lines as warnings", () => {
    const parsed = parseTraceText(
      "{nope}\n{\"id\":\"ok\",\"traceId\":\"t\",\"name\":\"n\",\"kind\":\"tool\",\"startTime\":1,\"endTime\":2}",
    );
    expect(parsed.warnings.length).toBeGreaterThan(0);
    expect(parsed.spans).toHaveLength(1);
  });

  it("keeps prompt text for the detail pane", () => {
    const parsed = parseTraceText(
      JSON.stringify([
        {
          id: "p",
          traceId: "t",
          name: "llm",
          kind: "llm",
          startTime: 1,
          endTime: 2,
          prompt: "hello",
          response: "world",
        },
      ]),
    );
    expect(parsed.spans[0]?.attributes.prompt).toBe("hello");
    expect(parsed.spans[0]?.attributes.output).toBe("world");
  });

  it("coerces numeric ids so parent links survive JSON logs", () => {
    const parsed = parseTraceText(
      JSON.stringify([
        { id: 0, traceId: 9, name: "root", kind: "agent", startTime: 1, endTime: 4 },
        { id: 1, traceId: 9, parentId: 0, name: "child", kind: "tool", startTime: 2, endTime: 3 },
      ]),
    );
    expect(parsed.spans.map((s) => s.id)).toEqual(["0", "1"]);
    expect(parsed.spans[1]?.parentId).toBe("0");
    expect(parsed.spans[0]?.traceId).toBe("9");
    const tree = nestSpans(parsed.spans);
    expect(tree).toHaveLength(1);
    expect(tree[0]?.children[0]?.id).toBe("1");
  });
});

describe("parseTime", () => {
  it("treats unix seconds as ms", () => {
    expect(parseTime(1735488000)).toBe(1735488000000);
  });

  it("keeps epoch milliseconds", () => {
    expect(parseTime(1735488000120)).toBe(1735488000120);
  });

  it("parses ISO-8601", () => {
    expect(parseTime("2026-01-01T00:00:00.000Z")).toBe(Date.parse("2026-01-01T00:00:00.000Z"));
  });

  it("keeps small relative timestamps as ms", () => {
    expect(parseTime(1000)).toBe(1000);
  });
});

describe("nestSpans", () => {
  it("builds a tree and depths", () => {
    const parsed = parseTraceText(sample);
    const tree = nestSpans(parsed.spans);
    expect(tree).toHaveLength(1);
    expect(tree[0]?.children).toHaveLength(2);
    expect(tree[0]?.children[0]?.depth).toBe(1);
  });

  it("promotes self-parent and cyclic links to roots", () => {
    const parsed = parseTraceText(
      JSON.stringify([
        { id: "a", traceId: "t", parentId: "b", name: "a", kind: "chain", startTime: 1, endTime: 2 },
        { id: "b", traceId: "t", parentId: "a", name: "b", kind: "chain", startTime: 2, endTime: 3 },
        { id: "c", traceId: "t", parentId: "c", name: "c", kind: "chain", startTime: 3, endTime: 4 },
      ]),
    );
    const tree = nestSpans(parsed.spans);
    const flat = flattenNested(tree);
    expect(flat.map((n) => n.id).sort()).toEqual(["a", "b", "c"]);
    expect(tree.find((n) => n.id === "c")?.parentId).toBeNull();
  });
});

describe("filterWithAncestors", () => {
  it("keeps parents of matching children", () => {
    const parsed = parseTraceText(sample);
    const rows = flattenNested(nestSpans(parsed.spans));
    const visible = filterWithAncestors(rows, (row) => row.kind === "tool");
    expect(visible.map((r) => r.id)).toEqual(["root", "tool"]);
    expect(visible.find((r) => r.id === "tool")?.depth).toBe(1);
  });

  it("does not loop on cyclic parent ids", () => {
    const parsed = parseTraceText(
      JSON.stringify([
        { id: "a", traceId: "t", parentId: "b", name: "a", kind: "tool", startTime: 1, endTime: 2 },
        { id: "b", traceId: "t", parentId: "a", name: "b", kind: "chain", startTime: 2, endTime: 3 },
      ]),
    );
    const rows = flattenNested(nestSpans(parsed.spans));
    const visible = filterWithAncestors(rows, (row) => row.id === "a");
    expect(visible.length).toBeGreaterThan(0);
    expect(visible.length).toBeLessThanOrEqual(2);
  });
});

describe("summarizeTrace", () => {
  it("handles an empty span list", () => {
    const summary = summarizeTrace("empty", []);
    expect(summary.spanCount).toBe(0);
    expect(summary.durationMs).toBe(0);
  });

  it("rolls up tokens and errors", () => {
    const parsed = parseTraceText(sample);
    const summary = summarizeTrace("t1", parsed.spans);
    expect(summary.errors).toBe(1);
    expect(summary.tokensIn).toBe(1000);
    expect(summary.tokensOut).toBe(100);
    expect(summary.durationMs).toBe(4000);
  });
});

describe("estimateUsd", () => {
  it("uses explicit usd when provided", () => {
    expect(estimateUsd({ usd: 1.5 })).toEqual({
      usd: 1.5,
      approximate: false,
      matchedModel: null,
    });
  });

  it("formats tiny values", () => {
    expect(formatUsd(0.00012)).toContain("0.000120");
  });

  it("matches dated mini models to the mini rate, not the base model", () => {
    expect(rateForModel("gpt-4o-mini-2024-07-18").matched).toBe("gpt-4o-mini");
    const mini = estimateUsd({ model: "gpt-4o-mini-2024-07-18", tokensIn: 1_000_000, tokensOut: 0 });
    const full = estimateUsd({ model: "gpt-4o-2024-08-06", tokensIn: 1_000_000, tokensOut: 0 });
    expect(mini.usd).toBe(0.15);
    expect(full.usd).toBe(2.5);
  });

  it("matches gpt-4.1-mini before gpt-4.1", () => {
    expect(rateForModel("gpt-4.1-mini-2025-04-14").matched).toBe("gpt-4.1-mini");
  });
});

describe("ingestSpans", () => {
  beforeEach(() => {
    resetStore();
  });

  it("merges by traceId+id so two traces can share span ids", () => {
    const a = parseTraceText(
      JSON.stringify([{ id: "root", traceId: "t1", name: "a", kind: "agent", startTime: 1, endTime: 2 }]),
    ).spans;
    const b = parseTraceText(
      JSON.stringify([{ id: "root", traceId: "t2", name: "b", kind: "agent", startTime: 3, endTime: 4 }]),
    ).spans;
    ingestSpans(a, "a");
    const store = ingestSpans(b, "b");
    expect(store.spans).toHaveLength(2);
    expect(store.spans.map(spanKey).sort()).toEqual(["t1:root", "t2:root"]);
  });
});
