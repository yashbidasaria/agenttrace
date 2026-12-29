import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

export type TraceRecord = Record<string, unknown>;

export type TraceSink = {
  write(record: TraceRecord): void | Promise<void>;
  writeMany?(records: TraceRecord[]): void | Promise<void>;
  flush?(): void | Promise<void>;
};

export function encodeJsonl(records: TraceRecord[]): string {
  return records.map((record) => `${JSON.stringify(record)}\n`).join("");
}

/** One JSON object per line on stdout. Ship with your log pipeline (CloudWatch, Loki, Datadog). */
export function stdoutSink(stream: { write(chunk: string): unknown } = process.stdout): TraceSink {
  return {
    write(record) {
      stream.write(encodeJsonl([record]));
    },
    writeMany(records) {
      if (records.length) stream.write(encodeJsonl(records));
    },
  };
}

export type MemorySink = TraceSink & { records(): TraceRecord[]; clear(): void };

/** Keep spans in process memory. Use for tests, short jobs, or a later flush. */
export function memorySink(): MemorySink {
  const held: TraceRecord[] = [];
  return {
    write(record) {
      held.push(record);
    },
    writeMany(records) {
      held.push(...records);
    },
    records() {
      return held.slice();
    },
    clear() {
      held.length = 0;
    },
  };
}

/** Append JSONL, but async (no sync syscall on the hot path). Still a local-dev sink. */
export function jsonlFile(filePath: string): TraceSink {
  const resolved = path.resolve(filePath);
  let ready: Promise<void> | undefined;
  const ensureDir = () => {
    ready ??= mkdir(path.dirname(resolved), { recursive: true }).then(() => undefined);
    return ready;
  };
  return {
    async write(record) {
      await ensureDir();
      await appendFile(resolved, encodeJsonl([record]), "utf8");
    },
    async writeMany(records) {
      if (!records.length) return;
      await ensureDir();
      await appendFile(resolved, encodeJsonl(records), "utf8");
    },
  };
}

/** POST JSONL to Agenttrace ingest or any compatible collector. Prefer wrapping with batchSink. */
export function httpIngest(url = "http://127.0.0.1:3333/api/v1/ingest"): TraceSink {
  async function post(records: TraceRecord[]) {
    if (!records.length) return;
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/jsonl" },
      body: encodeJsonl(records),
    });
    if (!res.ok) {
      throw new Error(`ingest ${res.status} ${await res.text()}`);
    }
  }
  return {
    write(record) {
      return post([record]);
    },
    writeMany(records) {
      return post(records);
    },
  };
}

/**
 * Buffer spans and flush on size or interval. One HTTP round-trip for many spans.
 * Call `flush()` before process exit.
 */
export function batchSink(
  inner: TraceSink,
  opts: { max?: number; intervalMs?: number } = {},
): TraceSink & { flush(): Promise<void> } {
  const max = opts.max ?? 32;
  const intervalMs = opts.intervalMs ?? 200;
  let buf: TraceRecord[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = async () => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (!buf.length) return;
    const records = buf;
    buf = [];
    if (inner.writeMany) await inner.writeMany(records);
    else {
      for (const record of records) await inner.write(record);
    }
  };

  const schedule = () => {
    if (timer || intervalMs <= 0) return;
    timer = setTimeout(() => {
      timer = undefined;
      void flush();
    }, intervalMs);
    timer.unref?.();
  };

  return {
    write(record) {
      buf.push(record);
      if (buf.length >= max) return flush();
      schedule();
    },
    writeMany(records) {
      buf.push(...records);
      if (buf.length >= max) return flush();
      schedule();
    },
    flush,
  };
}
