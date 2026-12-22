import { desc, getDb, inArray, tables } from "@kvaos/db";
import { AdminAction } from "@/components/admin/AdminAction";

export const dynamic = "force-dynamic";

export default async function AdminJobs() {
  const db = await getDb();
  const renders = await db.select().from(tables.renders).where(inArray(tables.renders.status, ["queued", "rendering", "failed"])).orderBy(desc(tables.renders.createdAt)).limit(50);
  const jobs = await db.select().from(tables.genJobs).where(inArray(tables.genJobs.status, ["queued", "running", "failed"])).orderBy(desc(tables.genJobs.createdAt)).limit(50);
  return (
    <>
      <h1 className="text-2xl font-bold">Jobs and renders</h1>
      <section className="space-y-2">
        <h2 className="text-lg font-bold">Renders</h2>
        <table className="w-full text-left text-sm">
          <thead><tr className="border-b border-line text-muted"><th className="py-2">Render</th><th>Tier</th><th>Status</th><th>Error</th><th></th></tr></thead>
          <tbody>
            {renders.map((r) => (
              <tr key={r.id} className="border-b border-line/60 align-top">
                <td className="py-2"><code className="text-xs">{r.id}</code><br /><span className="text-xs text-muted">{new Date(r.createdAt).toLocaleString()}</span></td>
                <td>{r.tier}</td>
                <td>{r.status}{r.stage ? ` · ${r.stage}` : ""}</td>
                <td className="max-w-xs truncate text-xs text-danger" title={r.error ?? ""}>{r.error}</td>
                <td>{r.status === "queued" ? <AdminAction body={{ action: "cancel_render", renderId: r.id }} label="Cancel" danger /> : r.status === "failed" ? <AdminAction body={{ action: "retry_render", renderId: r.id }} label="Retry" /> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">Generation jobs</h2>
          <AdminAction body={{ action: "reconcile_jobs" }} label="Reconcile stuck jobs (release holds)" />
        </div>
        <table className="w-full text-left text-sm">
          <thead><tr className="border-b border-line text-muted"><th className="py-2">Job</th><th>Model</th><th>Status</th><th>Estimate</th><th>Error</th></tr></thead>
          <tbody>
            {jobs.map((j) => (
              <tr key={j.id} className="border-b border-line/60">
                <td className="py-2"><code className="text-xs">{j.id}</code></td>
                <td>{j.modelId}</td>
                <td>{j.status}</td>
                <td>{j.estimateCredits}</td>
                <td className="max-w-xs truncate text-xs text-danger" title={j.error ?? ""}>{j.error}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
