/**
 * Load test (Node, no extra install). Mirrors infra/k6/load.js for machines without k6.
 *
 *   npm run load-test -- --url http://localhost:3100 --vus 20 --duration 60
 *   npm run load-test -- --vus 1000 --duration 120 --ramp 30 --think 2000   (1,000 users, each pausing ~2 s)
 *
 * Each virtual user loops over the public pages, the health check and (when KVAOS_LOAD_COOKIE is set to a
 * session cookie of a test account) a few signed-in API reads. Pass/fail thresholds match the k6 script:
 * p95 latency < 800 ms for pages, < 300 ms for /api/health, and < 1 % failed requests.
 */
type Sample = { name: string; ms: number; ok: boolean; status: number };

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
};

const BASE = arg("url", process.env.KVAOS_LOAD_URL ?? "http://localhost:3100").replace(/\/$/, "");
const VUS = Number(arg("vus", "20"));
const DURATION = Number(arg("duration", "60")) * 1000;
const COOKIE = process.env.KVAOS_LOAD_COOKIE;
/** Average pause between a user's requests (ms) and the time over which users start (s). */
const THINK = Number(arg("think", "350"));
const RAMP = Number(arg("ramp", "0")) * 1000;

const PUBLIC = ["/", "/en", "/pricing", "/gallery", "/features/davin-agent", "/blog", "/faq", "/legal/terms"];
const AUTHED = ["/api/usage", "/api/notifications", "/api/team", "/app"];

const samples: Sample[] = [];

const hit = async (name: string, path: string, headers: Record<string, string> = {}) => {
  const t0 = performance.now();
  try {
    const r = await fetch(BASE + path, { headers: { "User-Agent": "kvaos-load-test", ...headers }, redirect: "manual" });
    await r.arrayBuffer();
    samples.push({ name, ms: performance.now() - t0, ok: r.status < 400, status: r.status });
  } catch {
    samples.push({ name, ms: performance.now() - t0, ok: false, status: 0 });
  }
};

const vu = async (id: number, until: number) => {
  if (RAMP) await new Promise((r) => setTimeout(r, (id / VUS) * RAMP));
  let i = id;
  while (Date.now() < until) {
    await hit("page", PUBLIC[i++ % PUBLIC.length]!);
    await hit("health", "/api/health");
    if (COOKIE) await hit("api", AUTHED[i % AUTHED.length]!, { Cookie: COOKIE });
    await new Promise((r) => setTimeout(r, THINK * (0.5 + Math.random()))); // think time
  }
};

const pct = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
};

const main = async () => {
  const probe = await fetch(`${BASE}/api/health`).catch(() => null);
  if (!probe?.ok) {
    console.error(`Server not healthy at ${BASE}/api/health`);
    process.exit(2);
  }
  console.log(`Load test: ${VUS} users for ${DURATION / 1000}s (ramp ${RAMP / 1000}s, think ~${THINK} ms) against ${BASE}${COOKIE ? " (+ signed-in API)" : ""}`);
  const until = Date.now() + DURATION;
  await Promise.all(Array.from({ length: VUS }, (_, i) => vu(i, until)));

  const groups = ["page", "health", "api"].map((name) => {
    const g = samples.filter((s) => s.name === name);
    return { name, count: g.length, failed: g.filter((s) => !s.ok).length, p50: pct(g.map((s) => s.ms), 50), p95: pct(g.map((s) => s.ms), 95), max: pct(g.map((s) => s.ms), 100) };
  }).filter((g) => g.count);
  const total = samples.length;
  const failed = samples.filter((s) => !s.ok).length;
  const rps = total / ((DURATION - RAMP / 2) / 1000);
  console.table(groups.map((g) => ({ ...g, p50: Math.round(g.p50), p95: Math.round(g.p95), max: Math.round(g.max) })));
  const statuses = samples.reduce<Record<number, number>>((m, s) => ((m[s.status] = (m[s.status] ?? 0) + 1), m), {});
  console.log(`requests ${total} · ${rps.toFixed(1)} req/s · failed ${failed} (${((failed / Math.max(1, total)) * 100).toFixed(2)} %) · statuses ${JSON.stringify(statuses)}`);

  const checks = [
    ["failed requests < 1 %", failed / Math.max(1, total) < 0.01],
    ["page p95 < 800 ms", (groups.find((g) => g.name === "page")?.p95 ?? 0) < 800],
    ["health p95 < 300 ms", (groups.find((g) => g.name === "health")?.p95 ?? 0) < 300],
    ...(COOKIE ? [["api p95 < 800 ms", (groups.find((g) => g.name === "api")?.p95 ?? 0) < 800] as [string, boolean]] : []),
  ] as Array<[string, boolean]>;
  for (const [name, pass] of checks) console.log(`${pass ? "✓" : "✗"} ${name}`);
  process.exit(checks.every(([, p]) => p) ? 0 : 1);
};

void main();
