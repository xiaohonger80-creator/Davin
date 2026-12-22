import { ledger } from "@kvaos/db";
import { db, eq, tables } from "@/lib/server/db";
import { guardUser } from "@/lib/server/gen";

/** Credits: balance (sum of the ledger), today's spend vs the daily cap, usage by project/model/agent, recent entries. */
export async function GET(req: Request) {
  const g = await guardUser();
  if (g.error) return g.error;
  const d = await db();
  const ws = g.user.workspaceId;
  const days = Math.min(90, Math.max(1, Number(new URL(req.url).searchParams.get("days") ?? 30)));
  const since = new Date(Date.now() - days * 86400_000);
  const [[w], balance, today, usage, entries, projects] = await Promise.all([
    d.select().from(tables.workspaces).where(eq(tables.workspaces.id, ws)),
    ledger.balance(d, ws),
    ledger.committed(d, { workspaceId: ws, since: ledger.startOfDay() }),
    ledger.usage(d, ws, since),
    ledger.entries(d, ws, 100),
    d.select({ id: tables.projects.id, title: tables.projects.title }).from(tables.projects).where(eq(tables.projects.workspaceId, ws)),
  ]);
  const titles = Object.fromEntries(projects.map((p) => [p.id, p.title]));
  return Response.json({ balance, today, dailyCap: w?.dailyCapCredits ?? 0, maxConcurrency: w?.maxConcurrency ?? 2, days, usage: { ...usage, byProject: usage.byProject.map((r) => ({ ...r, title: r.key ? (titles[r.key] ?? r.key) : "—" })) }, entries });
}