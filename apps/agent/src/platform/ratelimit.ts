/**
 * Rate limits per user / IP / workspace. Sliding window counted in memory on each server instance; with
 * UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN set, a shared fixed window in Upstash Redis is used instead,
 * so limits hold across instances.
 */
export type RateResult = { ok: boolean; remaining: number; resetSec: number; limit: number };

type Bucket = number[];
const g = globalThis as unknown as { __kvaosRate?: Map<string, Bucket> };
const buckets = (g.__kvaosRate ??= new Map());

export const RATE_RULES = {
  auth: { max: 10, windowSec: 60 }, // login, signup, magic link, 2FA per IP
  api_write: { max: 120, windowSec: 60 }, // mutating API calls per user
  spend: { max: 30, windowSec: 60 }, // render / generate / Davin per workspace
  mcp: { max: 60, windowSec: 60 }, // MCP calls per API key
  public: { max: 30, windowSec: 60 }, // share page comments, abuse reports, contact form per IP
  webhook: { max: 600, windowSec: 60 },
} as const;
export type RateRule = keyof typeof RATE_RULES;

export const limitMemory = (key: string, max: number, windowSec: number, now = Date.now()): RateResult => {
  const since = now - windowSec * 1000;
  const b = (buckets.get(key) ?? []).filter((t: number) => t > since);
  const ok = b.length < max;
  if (ok) b.push(now);
  buckets.set(key, b);
  if (buckets.size > 50_000) for (const [k, v] of buckets) if (!v.length || v[v.length - 1]! < since) buckets.delete(k);
  const oldest = b[0] ?? now;
  return { ok, remaining: Math.max(0, max - b.length), resetSec: Math.max(1, Math.ceil((oldest + windowSec * 1000 - now) / 1000)), limit: max };
};

const limitUpstash = async (key: string, max: number, windowSec: number): Promise<RateResult> => {
  const url = process.env.UPSTASH_REDIS_REST_URL!;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN!;
  const win = Math.floor(Date.now() / 1000 / windowSec);
  const k = `rl:${key}:${win}`;
  const r = await fetch(`${url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify([["INCR", k], ["EXPIRE", k, String(windowSec + 1)]]),
  });
  if (!r.ok) throw new Error(`Upstash ${r.status}`);
  const [[, n]] = (await r.json()) as [[unknown, number]];
  const count = Number(n ?? 0);
  return { ok: count <= max, remaining: Math.max(0, max - count), resetSec: windowSec - (Math.floor(Date.now() / 1000) % windowSec), limit: max };
};

export const rateLimit = async (rule: RateRule, id: string): Promise<RateResult> => {
  const { max, windowSec } = RATE_RULES[rule];
  const key = `${rule}:${id}`;
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
    try {
      return await limitUpstash(key, max, windowSec);
    } catch {
      // Redis down: fall back to the per-instance limit rather than letting everything through.
    }
  }
  return limitMemory(key, max, windowSec);
};

export const rateHeaders = (r: RateResult): Record<string, string> => ({
  "RateLimit-Limit": String(r.limit),
  "RateLimit-Remaining": String(r.remaining),
  "RateLimit-Reset": String(r.resetSec),
  ...(r.ok ? {} : { "Retry-After": String(r.resetSec) }),
});
