import { describe, expect, it } from "vitest";
import { estimateUsd, formatUsd } from "../cost";
import { filterWithAncestors, flattenNested, nestSpans, summarizeTrace } from "../nest";
import { parseTraceText } from "../parse";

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
    expect(llm?.attributes.model).toBe("gpt-4.1");
  });

  it("parses a JSON array", () => {
    const parsed = parseTraceText(
      JSON.stringify([{ id: "a", traceId: "t", name: "n", kind: "llm", startTime: 1, endTime: 2 }]),
    );
    expect(parsed.spans[0]?.id).toBe("a");
  });

  it("records invalid lines as warnings", () => {
    const parsed = parseTraceText("{nope}\n{\"id\":\"ok\",\"traceId\":\"t\",\"name\":\"n\",\"kind\":\"tool\",\"startTime\":1,\"endTime\":2}");
    expect(parsed.warnings.length).toBeGreaterThan(0);
    expect(parsed.spans).toHaveLength(1);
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
});

describe("filterWithAncestors", () => {
  it("keeps parents of matching children", () => {
    const parsed = parseTraceText(sample);
    const rows = flattenNested(nestSpans(parsed.spans));
    const visible = filterWithAncestors(rows, (row) => row.kind === "tool");
    expect(visible.map((r) => r.id)).toEqual(["root", "tool"]);
    expect(visible.find((r) => r.id === "tool")?.depth).toBe(1);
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
    expect(estimateUsd({ usd: 1.5 })).toBe(1.5);
  });

  it("formats tiny values", () => {
    expect(formatUsd(0.00012)).toContain("0.000120");
  });
});
