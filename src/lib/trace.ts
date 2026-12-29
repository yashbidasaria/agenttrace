import { AsyncLocalStorage } from "node:async_hooks";
import type { TraceSink } from "./sinks";
import type { SpanKind, SpanStatus } from "./types";

export type { TraceRecord, TraceSink } from "./sinks";
export { batchSink, httpIngest, jsonlFile, memorySink, stdoutSink } from "./sinks";

export type SpanInit = {
  id?: string;
  kind?: SpanKind;
  parentId?: string | null;
  model?: string;
  provider?: string;
  toolName?: string;
  args?: unknown;
  prompt?: unknown;
};

export type SpanUpdate = {
  status?: SpanStatus;
  error?: string;
  output?: unknown;
  response?: unknown;
  tokensIn?: number;
  tokensOut?: number;
  usd?: number;
  prompt?: unknown;
  args?: unknown;
  model?: string;
};

export type SpanFn<T> = (span: ActiveSpan) => Promise<T> | T;

type AlsStore = { tracer: Tracer; parentId: string };
const als = new AsyncLocalStorage<AlsStore>();

function splitArgs<T>(
  initOrFn: SpanInit | SpanFn<T>,
  maybeFn?: SpanFn<T>,
): { init: SpanInit; fn: SpanFn<T> } {
  if (typeof initOrFn === "function") return { init: {}, fn: initOrFn };
  if (!maybeFn) throw new Error("span callback required");
  return { init: initOrFn, fn: maybeFn };
}

function qualify(kind: SpanKind, name: string): string {
  return name.includes(".") ? name : `${kind}.${name}`;
}

export class Tracer {
  readonly traceId: string;
  private seq = 0;
  private readonly sink: TraceSink;

  constructor(opts: { traceId?: string; sink: TraceSink }) {
    this.traceId = opts.traceId ?? `trc_${Date.now().toString(36)}`;
    this.sink = opts.sink;
  }

  /**
   * Wrap an agent function. Calling it starts `agent.run` (or `name`) and
   * parents any `llm` / `tool` spans opened inside — no `run.span` threading.
   */
  agent<A extends unknown[], R>(fn: (...args: A) => Promise<R> | R): (...args: A) => Promise<R>;
  agent<A extends unknown[], R>(
    name: string,
    fn: (...args: A) => Promise<R> | R,
  ): (...args: A) => Promise<R>;
  agent<A extends unknown[], R>(
    nameOrFn: string | ((...args: A) => Promise<R> | R),
    maybeFn?: (...args: A) => Promise<R> | R,
  ): (...args: A) => Promise<R> {
    const name = typeof nameOrFn === "string" ? nameOrFn : "run";
    const fn = typeof nameOrFn === "function" ? nameOrFn : maybeFn!;
    return (...args: A) => this.span(name, { kind: "agent" }, () => fn(...args));
  }

  span<T>(name: string, fn: SpanFn<T>): Promise<T>;
  span<T>(name: string, init: SpanInit, fn: SpanFn<T>): Promise<T>;
  async span<T>(name: string, initOrFn: SpanInit | SpanFn<T>, maybeFn?: SpanFn<T>): Promise<T> {
    const { init, fn } = splitArgs(initOrFn, maybeFn);
    const kind: SpanKind = init.kind ?? "chain";
    const id = init.id ?? `sp_${++this.seq}`;
    const parentId =
      init.parentId !== undefined ? init.parentId : (als.getStore()?.parentId ?? null);
    const record: Record<string, unknown> = {
      id,
      traceId: this.traceId,
      parentId,
      name: qualify(kind, name),
      kind,
      startTime: Date.now(),
      status: "ok",
    };
    if (init.model) record.model = init.model;
    if (init.provider) record.provider = init.provider;
    if (init.toolName) record.toolName = init.toolName;
    if (init.args !== undefined) record.args = init.args;
    if (init.prompt !== undefined) record.prompt = init.prompt;

    const active = new ActiveSpan(this, record);
    return als.run({ tracer: this, parentId: id }, async () => {
      try {
        const result = await fn(active);
        if (record.endTime === undefined) record.endTime = Date.now();
        await this.sink.write(record);
        return result;
      } catch (err) {
        record.status = "error";
        record.error = err instanceof Error ? err.message : String(err);
        record.endTime = Date.now();
        await this.sink.write(record);
        throw err;
      }
    });
  }

  llm<T>(name: string, fn: SpanFn<T>): Promise<T>;
  llm<T>(name: string, init: SpanInit, fn: SpanFn<T>): Promise<T>;
  llm<T>(name: string, initOrFn: SpanInit | SpanFn<T>, maybeFn?: SpanFn<T>): Promise<T> {
    const { init, fn } = splitArgs(initOrFn, maybeFn);
    return this.span(name, { ...init, kind: "llm" }, fn);
  }

  tool<T>(name: string, fn: SpanFn<T>): Promise<T>;
  tool<T>(name: string, init: SpanInit, fn: SpanFn<T>): Promise<T>;
  tool<T>(name: string, initOrFn: SpanInit | SpanFn<T>, maybeFn?: SpanFn<T>): Promise<T> {
    const { init, fn } = splitArgs(initOrFn, maybeFn);
    return this.span(name, { ...init, kind: "tool", toolName: init.toolName ?? name }, fn);
  }

  retriever<T>(name: string, fn: SpanFn<T>): Promise<T>;
  retriever<T>(name: string, init: SpanInit, fn: SpanFn<T>): Promise<T>;
  retriever<T>(name: string, initOrFn: SpanInit | SpanFn<T>, maybeFn?: SpanFn<T>): Promise<T> {
    const { init, fn } = splitArgs(initOrFn, maybeFn);
    return this.span(name, { ...init, kind: "retriever" }, fn);
  }

  async flush(): Promise<void> {
    await this.sink.flush?.();
  }
}

export class ActiveSpan {
  constructor(
    private readonly tracer: Tracer,
    private readonly record: Record<string, unknown>,
  ) {}

  get id(): string {
    return String(this.record.id);
  }

  set(update: SpanUpdate): void {
    if (update.status) this.record.status = update.status;
    if (update.error !== undefined) this.record.error = update.error;
    if (update.output !== undefined) this.record.output = update.output;
    if (update.response !== undefined) this.record.response = update.response;
    if (update.tokensIn !== undefined) this.record.tokensIn = update.tokensIn;
    if (update.tokensOut !== undefined) this.record.tokensOut = update.tokensOut;
    if (update.usd !== undefined) this.record.usd = update.usd;
    if (update.prompt !== undefined) this.record.prompt = update.prompt;
    if (update.args !== undefined) this.record.args = update.args;
    if (update.model !== undefined) this.record.model = update.model;
  }

  span<T>(name: string, fn: SpanFn<T>): Promise<T>;
  span<T>(name: string, init: SpanInit, fn: SpanFn<T>): Promise<T>;
  span<T>(name: string, initOrFn: SpanInit | SpanFn<T>, maybeFn?: SpanFn<T>): Promise<T> {
    const { init, fn } = splitArgs(initOrFn, maybeFn);
    return this.tracer.span(name, { ...init, parentId: init.parentId ?? this.id }, fn);
  }
}
