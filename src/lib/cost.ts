/** USD per 1M tokens. Approximate public list prices for demos and missing `usd`. */
const RATES: Record<string, { in: number; out: number }> = {
  "gpt-4.1-nano": { in: 0.1, out: 0.4 },
  "gpt-4.1-mini": { in: 0.4, out: 1.6 },
  "gpt-4.1": { in: 2, out: 8 },
  "gpt-4o-mini": { in: 0.15, out: 0.6 },
  "gpt-4o": { in: 2.5, out: 10 },
  "claude-sonnet-4.5": { in: 3, out: 15 },
  "claude-sonnet-4": { in: 3, out: 15 },
  "claude-haiku-4.5": { in: 1, out: 5 },
  "grok-4.1": { in: 3, out: 15 },
  "grok-4": { in: 3, out: 15 },
  "llama-3.3-70b": { in: 0.9, out: 0.9 },
};

export const DEFAULT_RATE = { in: 1, out: 5 };

export function rateForModel(model?: string): { in: number; out: number; matched: string | null } {
  if (!model) return { ...DEFAULT_RATE, matched: null };
  const key = model.toLowerCase().trim();
  if (RATES[key]) return { ...RATES[key], matched: key };
  const hit = Object.keys(RATES)
    .filter((k) => key.includes(k))
    .sort((a, b) => b.length - a.length)[0];
  return hit ? { ...RATES[hit], matched: hit } : { ...DEFAULT_RATE, matched: null };
}

export function estimateUsd(input: {
  model?: string;
  tokensIn?: number;
  tokensOut?: number;
  usd?: number;
}): { usd: number; approximate: boolean; matchedModel: string | null } {
  if (typeof input.usd === "number" && Number.isFinite(input.usd)) {
    return { usd: roundUsd(input.usd), approximate: false, matchedModel: null };
  }
  const rate = rateForModel(input.model);
  const tokensIn = input.tokensIn ?? 0;
  const tokensOut = input.tokensOut ?? 0;
  return {
    usd: roundUsd((tokensIn * rate.in + tokensOut * rate.out) / 1_000_000),
    approximate: true,
    matchedModel: rate.matched,
  };
}

export function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function formatUsd(value: number): string {
  if (value === 0) return "$0.00";
  if (value < 0.01) return `$${value.toFixed(6)}`;
  return `$${value.toFixed(4)}`;
}

export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = ((ms % 60_000) / 1000).toFixed(1);
  return `${minutes}m ${seconds}s`;
}
