import { desc, getDb, ilike, tables } from "@kvaos/db";
import { AdminAction } from "@/components/admin/AdminAction";

export const dynamic = "force-dynamic";

export default async function AdminUsers({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = "" } = await searchParams;
  const db = await getDb();
  const base = db
    .select({ id: tables.users.id, email: tables.users.email, name: tables.users.name, createdAt: tables.users.createdAt, suspendedAt: tables.users.suspendedAt, isAdmin: tables.users.isAdmin, deleteRequestedAt: tables.users.deleteRequestedAt, emailVerifiedAt: tables.users.emailVerifiedAt })
    .from(tables.users);
  const users = await (q ? base.where(ilike(tables.users.email, `%${q.replace(/[%_]/g, "")}%`)) : base).orderBy(desc(tables.users.createdAt)).limit(100);
  return (
    <>
      <h1 className="text-2xl font-bold">Users</h1>
      <form className="flex gap-2">
        <input name="q" defaultValue={q} placeholder="Search email" className="input max-w-xs" aria-label="Search email" />
        <button className="btn">Search</button>
      </form>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead><tr className="border-b border-line text-muted"><th className="py-2">User</th><th>Joined</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-b border-line/60 align-top">
                <td className="py-2">{u.name}<br /><span className="text-muted">{u.email}</span>{u.isAdmin ? <span className="ml-1 rounded bg-primary px-1 text-xs text-white">admin</span> : null}</td>
                <td>{new Date(u.createdAt).toLocaleDateString()}</td>
                <td>{u.suspendedAt ? <span className="text-danger">suspended</span> : u.deleteRequestedAt ? <span className="text-warning">deleting</span> : u.emailVerifiedAt ? "active" : "unverified"}</td>
                <td>{u.suspendedAt ? <AdminAction body={{ action: "unsuspend_user", userId: u.id }} label="Unsuspend" /> : <AdminAction body={{ action: "suspend_user", userId: u.id }} label="Suspend" danger confirm={`Suspend ${u.email}? They are signed out everywhere.`} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
