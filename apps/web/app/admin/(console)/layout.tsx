import Link from "next/link";
import { logout } from "@/app/actions";
import { requireAdmin } from "@/lib/server/auth";
import { isAdminOnly, webAppUrl } from "@/lib/server/surface";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin — Davin", robots: { index: false } };

const NAV = [
  ["/admin", "Overview"],
  ["/admin/users", "Users"],
  ["/admin/workspaces", "Workspaces & credits"],
  ["/admin/moderation", "Moderation"],
  ["/admin/jobs", "Jobs & renders"],
  ["/admin/models", "Model registry"],
  ["/admin/flags", "Feature flags"],
  ["/admin/lessons", "Davin learning"],
  ["/admin/audit", "Audit log"],
] as const;

/** Platform admins only, with a fresh 2FA check (requireAdmin). Every action is audited. */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdmin();
  const appHref = isAdminOnly() ? `${webAppUrl()}/app` : "/app";
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="border-b border-line bg-surface p-3 md:w-56 md:border-b-0 md:border-r" aria-label="Admin">
        <p className="mb-3 px-2 text-sm font-bold">🛡 Admin console</p>
        <nav className="flex gap-1 overflow-x-auto md:flex-col">
          {NAV.map(([href, label]) => <Link key={href} href={href} className="shrink-0 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2">{label}</Link>)}
          <a href={appHref} className="shrink-0 rounded-lg px-2 py-1.5 text-sm text-muted hover:bg-surface-2">← App</a>
        </nav>
        <div className="mt-4 hidden space-y-2 px-2 md:block">
          <p className="text-xs text-muted">{user.email}<br />2FA ✓</p>
          <form action={logout}>
            <button className="btn px-2 py-1 text-xs">Sign out</button>
          </form>
        </div>
      </aside>
      <main className="min-w-0 flex-1 space-y-6 p-6">{children}</main>
    </div>
  );
}
