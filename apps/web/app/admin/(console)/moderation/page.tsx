import { desc, eq, getDb, tables } from "@kvaos/db";
import { AdminAction } from "@/components/admin/AdminAction";

export const dynamic = "force-dynamic";

export default async function AdminModeration({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status = "open" } = await searchParams;
  const db = await getDb();
  const items = await db.select().from(tables.moderationItems).where(eq(tables.moderationItems.status, status)).orderBy(desc(tables.moderationItems.createdAt)).limit(100);
  return (
    <>
      <h1 className="text-2xl font-bold">Moderation queue</h1>
      <nav className="flex gap-2 text-sm">
        {["open", "taken_down", "cleared"].map((s) => <a key={s} href={`?status=${s}`} className={`btn px-3 py-1 ${s === status ? "border-accent" : ""}`}>{s}</a>)}
      </nav>
      {items.length === 0 ? <p className="text-muted">Nothing here.</p> : null}
      <ul className="space-y-3">
        {items.map((i) => (
          <li key={i.id} className="card space-y-2 p-4" data-testid="mod-item">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span className="rounded bg-surface-2 px-2 py-0.5">{i.kind}</span>
              <span>{i.reason}</span>
              <span>score {i.score.toFixed(2)}</span>
              <span>{i.refType}:{i.refId}</span>
              <span>project {i.projectId ?? "—"}</span>
              <span>{new Date(i.createdAt).toLocaleString()}</span>
              {i.reporter ? <span>reporter: {i.reporter}</span> : null}
            </div>
            <p className="whitespace-pre-wrap text-sm">{i.text || "—"}</p>
            {i.status === "open" ? (
              <div className="flex flex-wrap gap-3">
                <AdminAction body={{ action: "moderate", itemId: i.id, decision: "cleared" }} label="Clear" />
                <AdminAction body={{ action: "moderate", itemId: i.id, decision: "taken_down" }} label="Take down" danger confirm="Take this content down? Share links are disabled and the files are hidden." />
              </div>
            ) : (
              <p className="text-xs text-muted">{i.status} by {i.resolvedBy} {i.resolvedAt ? new Date(i.resolvedAt).toLocaleString() : ""}</p>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
