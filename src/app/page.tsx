import { connection } from "next/server";
import { Suspense } from "react";
import { TraceWorkbench } from "@/components/TraceWorkbench";
import { defaultTraceFile, ensureDefaultFile } from "@/lib/store";

export default function Home() {
  return (
    <Suspense fallback={<TraceFallback />}>
      <WorkbenchFromStore />
    </Suspense>
  );
}

function TraceFallback() {
  return (
    <div className="flex min-h-full flex-1 items-center justify-center bg-[#07080c] text-sm text-zinc-500">
      Loading traces…
    </div>
  );
}

async function WorkbenchFromStore() {
  await connection();
  const current = ensureDefaultFile(defaultTraceFile());
  return (
    <TraceWorkbench
      initialSpans={current.spans}
      initialSource={current.source}
      initialWarnings={current.warnings}
      initialLive={process.env.AGENTTRACE_LIVE !== "0"}
    />
  );
}
