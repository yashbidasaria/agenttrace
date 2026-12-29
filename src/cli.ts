import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseTraceText } from "./lib/parse";

function help() {
  console.log(`agenttrace — inspect LLM + tool traces

Usage:
  agenttrace [file.jsonl] [--port 3333]
  agenttrace view [file.jsonl] [--port 3333]
  agenttrace collect [--port 3333]
  agenttrace parse <file.jsonl>
  agenttrace --prod …          # next start, after npm run build

The UI binds 127.0.0.1 (no auth). Live poll is on so POST /api/v1/ingest
shows up without a refresh. Pass AGENTTRACE_LIVE=0 to start with Live off.
`);
}

function packageRoot(): string {
  const fromEnv = process.env.AGENTTRACE_ROOT;
  if (fromEnv && existsSync(path.join(fromEnv, "package.json"))) return fromEnv;
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
}

function parseArgs(argv: string[]) {
  const args = argv.slice(2);
  const flags: Record<string, string | boolean> = {};
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--help" || a === "-h") flags.help = true;
    else if (a === "--port" || a === "-p") flags.port = args[++i] ?? "3333";
    else if (a === "--prod") flags.prod = true;
    else rest.push(a);
  }
  return { flags, rest };
}

function hasProdBuild(root: string): boolean {
  return existsSync(path.join(root, ".next", "BUILD_ID"));
}

function startNext(root: string, env: Record<string, string>, port: string, prod: boolean) {
  const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
  if (!existsSync(nextBin)) {
    console.error(`Next.js is not installed in ${root}. Run npm install from the Agenttrace clone.`);
    process.exit(1);
  }
  if (prod && !hasProdBuild(root)) {
    console.error("No production build found. Run npm run build, or omit --prod to use next dev.");
    process.exit(1);
  }
  const cmd = prod ? "start" : "dev";
  console.log(`Starting Agenttrace UI on http://127.0.0.1:${port} (${cmd})`);
  const child = spawn(process.execPath, [nextBin, cmd, "--hostname", "127.0.0.1", "--port", port], {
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
  const root = packageRoot();
  const known = new Set(["view", "collect", "parse", "help"]);
  let command = rest[0] ?? "view";
  let fileArg = rest[1];
  if (rest[0] && !known.has(rest[0])) {
    command = "view";
    fileArg = rest[0];
  }
  const port = String(flags.port ?? "3333");
  const prod = Boolean(flags.prod);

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
    const env: Record<string, string> = {
      AGENTTRACE_ROOT: root,
    };
    if (file) env.AGENTTRACE_FILE = path.resolve(file);
    if (command === "collect") {
      env.AGENTTRACE_LIVE = "1";
      console.log(`POST traces to http://127.0.0.1:${port}/api/v1/ingest`);
    }
    startNext(root, env, port, prod);
    return;
  }

  help();
  process.exit(1);
}

main();
