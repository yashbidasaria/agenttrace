import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { nestSpans } from "../nest";
import { parseTraceText } from "../parse";
import { batchSink, jsonlFile, memorySink, stdoutSink, Tracer } from "../trace";

describe("Tracer", () => {
  it("writes nested JSONL that parseTraceText can open", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "agenttrace-"));
    const file = path.join(dir, "run.jsonl");
    const tracer = new Tracer({ traceId: "trc_ex", sink: jsonlFile(file) });

    await tracer.span("agent.run", { kind: "agent", id: "root" }, async (run) => {
      await run.span("llm.plan", { kind: "llm", model: "gpt-4.1", prompt: "hi" }, async (span) => {
        span.set({ tokensIn: 10, tokensOut: 4, output: "search" });
      });
      await expect(
        run.span("tool.fail", { kind: "tool", toolName: "boom" }, async () => {
          throw new Error("nope");
        }),
      ).rejects.toThrow("nope");
    });

    const parsed = parseTraceText(readFileSync(file, "utf8"));
    expect(parsed.spans).toHaveLength(3);
    const tree = nestSpans(parsed.spans);
    expect(tree).toHaveLength(1);
    expect(tree[0]?.id).toBe("root");
    expect(tree[0]?.children.map((c) => c.name).sort()).toEqual(["llm.plan", "tool.fail"]);
    expect(parsed.spans.find((s) => s.name === "tool.fail")?.status).toBe("error");
    expect(parsed.spans.find((s) => s.name === "llm.plan")?.attributes.prompt).toBe("hi");
  });

  it("keeps spans in memory with no filesystem", async () => {
    const mem = memorySink();
    const tracer = new Tracer({ traceId: "trc_mem", sink: mem });
    await tracer.span("agent.run", { kind: "agent" }, async () => "ok");
    expect(mem.records()).toHaveLength(1);
    expect(mem.records()[0]?.name).toBe("agent.run");
  });

  it("batches writes before hitting the inner sink", async () => {
    const mem = memorySink();
    const batched = batchSink(mem, { max: 3, intervalMs: 0 });
    const tracer = new Tracer({ traceId: "trc_batch", sink: batched });
    await tracer.span("a", { kind: "chain", id: "a" }, async () => null);
    await tracer.span("b", { kind: "chain", id: "b" }, async () => null);
    expect(mem.records()).toHaveLength(0);
    await tracer.span("c", { kind: "chain", id: "c" }, async () => null);
    expect(mem.records()).toHaveLength(3);
  });

  it("writes JSONL to an in-memory stream", async () => {
    let buf = "";
    const tracer = new Tracer({
      traceId: "trc_out",
      sink: stdoutSink({ write: (chunk) => (buf += chunk) }),
    });
    await tracer.span("agent.run", { kind: "agent" }, async () => null);
    expect(buf.split("\n").filter(Boolean)).toHaveLength(1);
    expect(JSON.parse(buf).name).toBe("agent.run");
  });

  it("starts a root span when the wrapped agent is called", async () => {
    const mem = memorySink();
    const tracer = new Tracer({ traceId: "t", sink: mem });
    const handle = tracer.agent(async (q: string) => {
      await tracer.llm("plan", async (s) => {
        s.set({ output: q });
      });
      await tracer.tool("search_docs", { args: { q } }, async (s) => {
        s.set({ output: 1 });
      });
      return "ok";
    });
    expect(mem.records()).toHaveLength(0);
    await expect(handle("hi")).resolves.toBe("ok");
    const names = mem.records().map((r) => r.name);
    expect(names.sort()).toEqual(["agent.run", "llm.plan", "tool.search_docs"]);
    const root = mem.records().find((r) => r.name === "agent.run");
    const llm = mem.records().find((r) => r.name === "llm.plan");
    expect(llm?.parentId).toBe(root?.id);
  });
});
