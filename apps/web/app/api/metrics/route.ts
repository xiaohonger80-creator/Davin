import { getDb, gte, sql, tables } from "@kvaos/db";
import { metrics, safeEqual } from "@kvaos/agent";
import { queueDepth } from "@/lib/server/renders";

export const dynamic = "force-dynamic";

/**
 * Prometheus metrics for Grafana (infra/grafana/dashboards). Needs `Authorization: Bearer $METRICS_TOKEN`;
 * without a token configured it answers only on localhost.
 */
export async function GET(req: Request) {
  const token = process.env.METRICS_TOKEN;
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const host = new URL(req.url).hostname;
  if (token ? !safeEqual(given, token) : !["localhost", "127.0.0.1", "::1"].includes(host)) return new Response("Forbidden", { status: 403 });
  const db = await getDb();
  const since = new Date(Date.now() - 30 * 86400_000);
  const one = async (q: Promise<Array<{ n: unknown }>>) => Number((await q)[0]?.n ?? 0);
  const gauges = [
    { name: "render_queue_depth", help: "Renders waiting or running", value: queueDepth() },
    { name: "renders_running", help: "Renders in progress", value: await one(db.select({ n: sql`count(*)` }).from(tables.renders).where(sql`${tables.renders.status} = 'rendering'`)) },
    { name: "gen_jobs_running", help: "Generation jobs in progress", value: await one(db.select({ n: sql`count(*)` }).from(tables.genJobs).where(sql`${tables.genJobs.status} in ('queued','running')`)) },
    { name: "users_total", help: "Accounts", value: await one(db.select({ n: sql`count(*)` }).from(tables.users)) },
    { name: "active_users_30d", help: "Users with a session in 30 days", value: await one(db.select({ n: sql`count(distinct ${tables.sessions.userId})` }).from(tables.sessions).where(gte(tables.sessions.createdAt, since))) },
    { name: "credits_spent_30d", help: "Credits captured minus refunds, 30 days", value: -(await one(db.select({ n: sql`coalesce(sum(${tables.creditsLedger.amount}),0)` }).from(tables.creditsLedger).where(sql`${tables.creditsLedger.kind} in ('capture','refund') and ${tables.creditsLedger.createdAt} >= ${since}`))) },
    { name: "revenue_cents_30d", help: "Paid invoices, 30 days (all currencies summed)", value: await one(db.select({ n: sql`coalesce(sum(${tables.invoices.amountCents}),0)` }).from(tables.invoices).where(sql`${tables.invoices.status} = 'paid' and ${tables.invoices.createdAt} >= ${since}`)) },
    { name: "render_failures_24h", help: "Failed renders, 24 h", value: await one(db.select({ n: sql`count(*)` }).from(tables.renders).where(sql`${tables.renders.status} = 'failed' and ${tables.renders.createdAt} >= now() - interval '1 day'`)) },
    { name: "moderation_open", help: "Open moderation items", value: await one(db.select({ n: sql`count(*)` }).from(tables.moderationItems).where(sql`${tables.moderationItems.status} = 'open'`)) },
  ];
  return new Response(metrics.render(gauges), { headers: { "Content-Type": "text/plain; version=0.0.4", "Cache-Control": "no-store" } });
}