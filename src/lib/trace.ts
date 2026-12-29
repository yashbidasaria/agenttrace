import type { TraceSink } from "./sinks";
import type { SpanKind, SpanStatus } from "./types";

export type { TraceRecord, TraceSink } from "./sinks";
export { batchSink, httpIngest, jsonlFile, memorySink, stdoutSink } from "./sinks";

export type SpanInit = {
  id?: string;
  kind: SpanKind;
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

export class Tracer {
  readonly traceId: string;
  private seq = 0;
  private readonly sink: TraceSink;

  constructor(opts: { traceId?: string; sink: TraceSink }) {
    this.traceId = opts.traceId ?? `trc_${Date.now().toString(36)}`;
    this.sink = opts.sink;
  }

  async span<T>(name: string, init: SpanInit, fn: (span: ActiveSpan) => Promise<T> | T): Promise<T> {
    const id = init.id ?? `sp_${++this.seq}`;
    const record: Record<string, unknown> = {
      id,
      traceId: this.traceId,
      parentId: init.parentId ?? null,
      name,
      kind: init.kind,
      startTime: Date.now(),
      status: "ok",
    };
    if (init.model) record.model = init.model;
    if (init.provider) record.provider = init.provider;
    if (init.toolName) record.toolName = init.toolName;
    if (init.args !== undefined) record.args = init.args;
    if (init.prompt !== undefined) record.prompt = init.prompt;

    const active = new ActiveSpan(this, record);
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

  async span<T>(name: string, init: SpanInit, fn: (span: ActiveSpan) => Promise<T> | T): Promise<T> {
    return this.tracer.span(name, { ...init, parentId: init.parentId ?? this.id }, fn);
  }
}
