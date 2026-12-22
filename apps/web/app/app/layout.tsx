import Link from "next/link";
import { requireUser } from "@/lib/server/auth";
import { getT } from "@/lib/server/i18n";
import { isWebOnly } from "@/lib/server/surface";
import { redirect } from "next/navigation";
import { PLANS, ROLE_LABELS } from "@kvaos/shared";
import { logout, resendVerification, switchWorkspace } from "@/app/actions";
import { LanguageToggle } from "@/components/LanguageToggle";
import { NotificationBell } from "@/components/NotificationBell";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  // New accounts finish the 3-step welcome first (language, use, first template).
  if (!user.onboarded) redirect("/onboarding");
  const { locale, t } = await getT();
  const km = locale === "km";
  const nav = [
    { href: "/app", label: t("nav.projects"), icon: "▦" },
    { href: "/app/library", label: t("nav.library"), icon: "▤", soon: false },
    { href: "/app/learning", label: km ? "អ្វីដែល Davin បានរៀន" : "What Davin learned", icon: "✦", soon: false },
    { href: "/app/settings/usage", label: t("nav.usage"), icon: "◎", soon: false },
    { href: "/app/settings/billing", label: km ? "ការបង់ប្រាក់" : "Billing", icon: "＄", soon: false },
    { href: "/app/settings/members", label: km ? "ក្រុម" : "Team", icon: "👥", soon: false },
    { href: "/app/settings/account", label: t("nav.settings"), icon: "⚙", soon: false },
    ...(user.isAdmin && !isWebOnly() ? [{ href: "/admin", label: km ? "កុងសូលអ្នកគ្រប់គ្រង" : "Admin console", icon: "🛡", soon: false }] : []),
  ];
  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-56 shrink-0 flex-col gap-1 border-r border-line bg-surface p-3 md:flex" aria-label="Main">
        <Link href="/app" className="mb-4 px-2 text-sm font-bold">
          <span className="bg-gradient-to-r from-accent via-primary to-pink-400 bg-clip-text text-transparent">Davin</span>
        </Link>
        {nav.map((n) => (
          <Link
            key={n.label}
            href={n.soon ? "#" : n.href}
            aria-disabled={n.soon}
            className={`flex items-center gap-2 rounded-lg px-2 py-2 text-sm hover:bg-surface-2 ${n.soon ? "pointer-events-none opacity-40" : ""}`}
          >
            <span aria-hidden>{n.icon}</span> {n.label}
          </Link>
        ))}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2">
          <div className="flex min-w-0 items-center gap-2 text-sm text-muted">
            {user.workspaces.length > 1 ? (
              <form action={switchWorkspace} className="flex items-center gap-1">
                <select name="workspaceId" defaultValue={user.workspaceId} className="input w-44 py-1 text-sm" aria-label={km ? "កន្លែងធ្វើការ" : "Workspace"}>
                  {user.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
                <button className="btn px-2 py-1 text-xs">{km ? "ប្ដូរ" : "Switch"}</button>
              </form>
            ) : (
              <span className="truncate">{user.workspaceName}</span>
            )}
            <span className="hidden rounded bg-surface-2 px-2 py-0.5 text-xs sm:inline">{PLANS[user.plan].name[locale]} · {user.role ? ROLE_LABELS[user.role][locale] : ""}</span>
          </div>
          <div className="flex items-center gap-2">
            <NotificationBell label={t("notify.title")} empty={t("notify.empty")} />
            <LanguageToggle locale={locale} back="/app" />
            <form action={logout}>
              <button className="btn px-3 py-1 text-sm">{t("nav.logout")}</button>
            </form>
          </div>
        </header>
        {!user.verified ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-warning/10 px-4 py-2 text-sm text-warning">
            <span>{t("auth.verifyFirst")} {t("auth.checkEmail")}</span>
            <form action={resendVerification}>
              <button className="underline">↻</button>
            </form>
          </div>
        ) : null}
        {user.workspaceSuspended ? (
          <div role="alert" className="border-b border-line bg-danger/10 px-4 py-2 text-sm text-danger">
            {km ? "កន្លែងធ្វើការនេះត្រូវបានផ្អាក៖ អ្នកអាចមើល និងនាំចេញ ប៉ុន្តែមិនអាចកែ ឬបញ្ចេញវីដេអូទេ។ សូមទាក់ទងជំនួយ។" : "This workspace is suspended: you can view and export, but not edit or render. Contact support."}
          </div>
        ) : null}
        <nav className="flex gap-3 overflow-x-auto border-b border-line px-4 py-2 text-sm md:hidden" aria-label="Main">
          {nav.map((n) => <Link key={n.label} href={n.href} className="shrink-0 text-muted">{n.label}</Link>)}
        </nav>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
