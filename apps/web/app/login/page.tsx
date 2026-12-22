import Link from "next/link";
import { redirect } from "next/navigation";
import { MESSAGES } from "@kvaos/ui";
import { logout } from "@/app/actions";
import { getCurrentUser } from "@/lib/server/auth";
import { getT } from "@/lib/server/i18n";
import { defaultHome, isAdminOnly } from "@/lib/server/surface";
import { AuthShell } from "@/components/AuthShell";
import { LoginForm } from "@/components/AuthForms";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : undefined;
  const user = await getCurrentUser();
  if (user && error !== "admin") redirect(safeNext ?? defaultHome());
  const { locale, t } = await getT();
  const km = locale === "km";
  return (
    <AuthShell title={isAdminOnly() ? (km ? "ចូល Admin — Davin" : "Admin Sign-in — Davin") : t("auth.login")} tagline={t("app.tagline")} locale={locale} back="/login">
      {error === "admin" ? (
        <div role="alert" className="space-y-2 rounded-lg border border-warning/60 bg-warning/10 p-3 text-sm">
          <p>{km ? "គណនីនេះមិនមានសិទ្ធិ Admin ទេ (ឬមិនទាន់បញ្ជាក់អ៊ីមែល)។" : "This account does not have admin access yet (or its email is not verified)."}</p>
          {process.env.NODE_ENV !== "production" ? (
            <p className="text-xs"><Link className="underline" href="/dev/mailbox">/dev/mailbox</Link></p>
          ) : null}
          {user ? (
            <form action={logout}>
              <button className="btn px-3 py-1 text-xs">{t("nav.logout")}</button>
            </form>
          ) : null}
        </div>
      ) : null}
      <LoginForm t={MESSAGES[locale]} next={safeNext} />
    </AuthShell>
  );
}
