import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseTraceText } from "./lib/parse";

function help() {
  console.log(`agenttrace — inspect LLM + tool traces

Usage:
  agenttrace [file.jsonl] [--port 3333]
  agenttrace view [file.jsonl] [--port 3333]
  agenttrace collect [--port 3333]
  agenttrace parse <file.jsonl>
`);
}

function findRoot(start: string): string {
  let dir = start;
  for (;;) {
    const pkg = path.join(dir, "package.json");
    if (existsSync(pkg)) {
      try {
        const json = JSON.parse(readFileSync(pkg, "utf8")) as { name?: string };
        if (json.name === "agenttrace") return dir;
      } catch {
        /* keep walking */
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
}

function parseArgs(argv: string[]) {
  const args = argv.slice(2);
  const flags: Record<string, string | boolean> = {};
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--help" || a === "-h") flags.help = true;
    else if (a === "--port" || a === "-p") flags.port = args[++i] ?? "3333";
    else rest.push(a);
  }
  return { flags, rest };
}

function startNext(root: string, env: Record<string, string>, port: string) {
  const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
  const built = existsSync(path.join(root, ".next"));
  const cmd = built ? "start" : "dev";
  console.log(`Starting Agenttrace UI on http://127.0.0.1:${port} (${cmd})`);
  const child = spawn(process.execPath, [nextBin, cmd, "--port", port], {
    cwd: root,
    env: { ...process.env, ...env, PORT: port },
    stdio: "inherit",
  });
  child.on("exit", (code) => process.exit(code ?? 0));
}

function main() {
  const { flags, rest } = parseArgs(process.argv);
  if (flags.help || rest[0] === "help") {
    help();
    return;
  }
  const root = findRoot(process.cwd());
  const known = new Set(["view", "collect", "parse", "help"]);
  let command = rest[0] ?? "view";
  let fileArg = rest[1];
  if (rest[0] && !known.has(rest[0])) {
    command = "view";
    fileArg = rest[0];
  }
  const port = String(flags.port ?? "3333");

  if (command === "parse") {
    const file = rest[1];
    if (!file) {
      console.error("parse requires a file");
      process.exit(1);
    }
    const parsed = parseTraceText(readFileSync(file, "utf8"));
    console.log(
      JSON.stringify(
        { spans: parsed.spans.length, traces: Object.keys(parsed.traces), warnings: parsed.warnings },
        null,
        2,
      ),
    );
    return;
  }

  if (command === "view" || command === "collect") {
    const file = command === "view" ? fileArg : undefined;
    if (file && !existsSync(file)) {
      console.error(`file not found: ${file}`);
      process.exit(1);
    }
    if (file) {
      const parsed = parseTraceText(readFileSync(file, "utf8"));
      console.log(`Loaded ${parsed.spans.length} spans from ${file}`);
      if (parsed.warnings.length) console.warn(parsed.warnings.join("\n"));
    }
    const env: Record<string, string> = {};
    if (file) env.AGENTTRACE_FILE = path.resolve(file);
    if (command === "collect") {
      console.log(`POST traces to http://127.0.0.1:${port}/api/v1/ingest`);
    }
    startNext(root, env, port);
    return;
  }

  help();
  process.exit(1);
}

main();
