import { expect, test, type Page } from "@playwright/test";
import { api, onboardWithTemplate, signUp, uniqueEmail, verifyEmail } from "./helpers";

/**
 * Render-queue load test (run on its own: `npm run e2e -- --project load`).
 * USERS free workspaces each ask for 3 draft renders at the same moment:
 *  - the per-workspace cap accepts 2 and answers 429 + Retry-After for the 3rd;
 *  - every accepted render finishes (no failures, no lost jobs);
 *  - the queue is fair: every workspace's first render finishes before any workspace's second one starts finishing.
 * Prints queue wait and render time percentiles.
 */
const USERS = Number(process.env.KVAOS_LOAD_USERS ?? 6);

type R = { id: string; status: string; error?: string | null; createdAt: string; finishedAt?: string | null; seconds?: number | null };

test("render queue: per-workspace caps, no failures, fair order", async ({ browser }) => {
  test.skip(process.env.KVAOS_LOAD !== "1", "load test: set KVAOS_LOAD=1");
  test.setTimeout(30 * 60_000);
  const users: Array<{ page: Page; projectId: string }> = [];
  for (let i = 0; i < USERS; i++) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const email = uniqueEmail(`queue${i}`);
    await signUp(page, { name: `Queue ${i}`, email });
    await verifyEmail(page, email);
    users.push({ page, projectId: await onboardWithTemplate(page) });
  }

  // Everyone asks for 3 renders at once.
  const t0 = Date.now();
  const asks = await Promise.all(
    users.flatMap((u) => [0, 1, 2].map((k) => api<{ id?: string; error?: string }>(u.page, `/api/projects/${u.projectId}/renders`, { method: "POST", body: { tier: "draft" } }).then((r) => ({ u, k, r })))),
  );
  for (const u of users) {
    const mine = asks.filter((a) => a.u === u);
    expect(mine.filter((a) => a.r.status === 202).length, JSON.stringify(mine.map((a) => a.r))).toBe(2);
    expect(mine.filter((a) => a.r.status === 429).length).toBe(1);
  }
  const retry = await users[0]!.page.request.post(`/api/projects/${users[0]!.projectId}/renders`, { data: { tier: "draft" } });
  expect(retry.status()).toBe(429);
  expect(retry.headers()["retry-after"]).toBeTruthy();

  // Wait for all accepted renders.
  const accepted = asks.filter((a) => a.r.status === 202).map((a) => ({ u: a.u, id: a.r.json.id! }));
  const done = new Map<string, R>();
  while (done.size < accepted.length) {
    expect(Date.now() - t0, `only ${done.size}/${accepted.length} renders finished`).toBeLessThan(25 * 60_000);
    for (const u of users) {
      const list = (await api<{ renders: R[] }>(u.page, `/api/projects/${u.projectId}/renders`)).json.renders;
      for (const r of list) if (accepted.some((a) => a.id === r.id) && (r.status === "done" || r.status === "failed")) done.set(r.id, r);
    }
    await users[0]!.page.waitForTimeout(3000);
  }
  const failed = [...done.values()].filter((r) => r.status === "failed");
  expect(failed, JSON.stringify(failed)).toHaveLength(0);

  // Fairness: each user's first finished render, then their second.
  const finish = (id: string) => new Date(done.get(id)!.finishedAt!).getTime();
  const firsts = users.map((u) => Math.min(...accepted.filter((a) => a.u === u).map((a) => finish(a.id))));
  const seconds = users.map((u) => Math.max(...accepted.filter((a) => a.u === u).map((a) => finish(a.id))));
  expect(Math.max(...firsts)).toBeLessThanOrEqual(Math.min(...seconds));

  const waits = accepted.map((a) => (finish(a.id) - new Date(done.get(a.id)!.createdAt).getTime()) / 1000).sort((x, y) => x - y);
  const render = [...done.values()].map((r) => r.seconds ?? 0).sort((x, y) => x - y);
  const pct = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))]!.toFixed(1);
  console.log(`[render-queue] users=${USERS} renders=${accepted.length} total=${((Date.now() - t0) / 1000).toFixed(0)}s · request→done p50=${pct(waits, 50)}s p95=${pct(waits, 95)}s · render p50=${pct(render, 50)}s p95=${pct(render, 95)}s`);
});
