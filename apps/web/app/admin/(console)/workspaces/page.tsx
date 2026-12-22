import { desc, getDb, ledger, tables } from "@kvaos/db";
import { PLAN_ORDER } from "@kvaos/shared";
import { AdminAction } from "@/components/admin/AdminAction";

export const dynamic = "force-dynamic";

export default async function AdminWorkspaces() {
  const db = await getDb();
  const rows = await db.select().from(tables.workspaces).orderBy(desc(tables.workspaces.createdAt)).limit(100);
  const withBalance = await Promise.all(rows.map(async (w) => ({ ...w, balance: await ledger.balance(db, w.id) })));
  return (
    <>
      <h1 className="text-2xl font-bold">Workspaces and credits</h1>
      <p className="text-sm text-muted">Grants and plan changes need a reason and are written to the audit log. Negative amounts remove credits.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead><tr className="border-b border-line text-muted"><th className="py-2">Workspace</th><th>Plan</th><th>Balance</th><th>Grant credits</th><th>Plan</th><th>Status</th></tr></thead>
          <tbody>
            {withBalance.map((w) => (
              <tr key={w.id} className="border-b border-line/60 align-top">
                <td className="py-2">{w.name}<br /><code className="text-xs text-muted">{w.id}</code></td>
                <td>{w.plan}{w.subscriptionStatus ? <span className="text-xs text-muted"> ({w.subscriptionStatus})</span> : null}</td>
                <td>{w.balance.toLocaleString()}</td>
                <td>
                  <AdminAction body={{ action: "grant_credits", workspaceId: w.id }} label="Grant">
                    <input name="amount" type="number" required className="input w-24 py-1 text-xs" placeholder="±credits" aria-label="Amount" />
                  </AdminAction>
                </td>
                <td>
                  <AdminAction body={{ action: "set_plan", workspaceId: w.id }} label="Set">
                    <select name="plan" defaultValue={w.plan} className="input w-24 py-1 text-xs" aria-label="Plan">{PLAN_ORDER.map((p) => <option key={p}>{p}</option>)}</select>
                  </AdminAction>
                </td>
                <td>
                  {w.suspendedAt ? (
                    <><span className="text-danger">suspended</span><AdminAction body={{ action: "unsuspend_workspace", workspaceId: w.id }} label="Unsuspend" /></>
                  ) : (
                    <AdminAction body={{ action: "suspend_workspace", workspaceId: w.id }} label="Suspend" danger confirm={`Suspend ${w.name}?`} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
