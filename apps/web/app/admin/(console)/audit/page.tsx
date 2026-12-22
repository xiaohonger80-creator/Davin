import { getDb } from "@kvaos/db";
import { listAudit } from "@kvaos/agent";

export const dynamic = "force-dynamic";

/** Append-only (database trigger): rows cannot be edited or deleted, except the purge that removes emails. */
export default async function AdminAudit() {
  const rows = await listAudit(await getDb(), 300);
  return (
    <>
      <h1 className="text-2xl font-bold">Audit log</h1>
      <p className="text-sm text-muted">Append-only. Admin actions, billing changes, role changes, takedowns and 2FA events.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm" data-testid="audit">
          <thead><tr className="border-b border-line text-muted"><th className="py-2">Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Detail</th><th>IP</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line/60 align-top">
                <td className="whitespace-nowrap py-2 text-xs">{new Date(r.createdAt).toLocaleString()}</td>
                <td className="text-xs">{r.actorEmail ?? r.actorId ?? "system"}</td>
                <td><code className="text-xs">{r.action}</code></td>
                <td className="text-xs">{r.targetType}:{r.targetId}</td>
                <td className="max-w-sm truncate text-xs text-muted" title={JSON.stringify(r.detail)}>{JSON.stringify(r.detail)}</td>
                <td className="text-xs">{r.ip}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
