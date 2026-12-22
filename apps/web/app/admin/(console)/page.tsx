import { getDb, gte, sql, tables } from "@kvaos/db";
import { queueDepth } from "@/lib/server/renders";

export const dynamic = "force-dynamic";

const n = (rows: Array<{ n: unknown }>) => Number(rows[0]?.n ?? 0);

export default async function AdminHome() {
  const db = await getDb();
  const since = new Date(Date.now() - 30 * 86400_000);
  const stats: Array<[string, number | string]> = [
    ["Users", n(await db.select({ n: sql`count(*)` }).from(tables.users))],
    ["Workspaces", n(await db.select({ n: sql`count(*)` }).from(tables.workspaces))],
    ["Paid workspaces", n(await db.select({ n: sql`count(*)` }).from(tables.workspaces).where(sql`${tables.workspaces.plan} <> 'free'`))],
    ["Suspended", n(await db.select({ n: sql`count(*)` }).from(tables.workspaces).where(sql`${tables.workspaces.suspendedAt} is not null`))],
    ["Open moderation", n(await db.select({ n: sql`count(*)` }).from(tables.moderationItems).where(sql`${tables.moderationItems.status} = 'open'`))],
    ["Render queue", queueDepth()],
    ["Failed renders (24 h)", n(await db.select({ n: sql`count(*)` }).from(tables.renders).where(sql`${tables.renders.status} = 'failed' and ${tables.renders.createdAt} >= now() - interval '1 day'`))],
    ["Credits spent (30 d)", -n(await db.select({ n: sql`coalesce(sum(${tables.creditsLedger.amount}),0)` }).from(tables.creditsLedger).where(sql`${tables.creditsLedger.kind} in ('capture','refund') and ${tables.creditsLedger.createdAt} >= ${since}`))],
    ["Revenue (30 d)", `$${(n(await db.select({ n: sql`coalesce(sum(${tables.invoices.amountCents}),0)` }).from(tables.invoices).where(sql`${tables.invoices.status} = 'paid' and ${tables.invoices.createdAt} >= ${since}`)) / 100).toFixed(2)}`],
    ["Sign-ups (30 d)", n(await db.select({ n: sql`count(*)` }).from(tables.users).where(gte(tables.users.createdAt, since)))],
  ];
  return (
    <>
      <h1 className="text-2xl font-bold">Overview</h1>
      {process.env.KVAOS_LEGAL_REVIEWED !== "1" ? (
        <div role="alert" className="rounded-lg border border-warning/60 bg-warning/10 p-3 text-sm">
          <b>⚖ Legal pages are drafts.</b> Terms, Privacy, Acceptable use and Refund policy (<code>/legal/*</code>) were written without a lawyer.
          Have a lawyer in Cambodia review them (data protection, consumer and e-commerce law, AI content and likeness rules) before a public launch,
          then set <code>KVAOS_LEGAL_REVIEWED=1</code> to hide this notice.
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {stats.map(([label, v]) => (
          <div key={label} className="card p-4">
            <p className="text-xs text-muted">{label}</p>
            <p className="text-2xl font-bold">{typeof v === "number" ? v.toLocaleString() : v}</p>
          </div>
        ))}
      </div>
      <p className="text-sm text-muted">Prometheus metrics: <code>/api/metrics</code> (Bearer METRICS_TOKEN) · Health: <code>/api/health</code> · Dashboards: <code>infra/grafana</code>.</p>
    </>
  );
}
