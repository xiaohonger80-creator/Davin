import { notFound, redirect } from "next/navigation";
import { decryptSecret, otpauthUri } from "@kvaos/agent";
import { startTotpSetup } from "@/app/actions";
import { requireUser } from "@/lib/server/auth";
import { db, eq, tables } from "@/lib/server/db";
import { isAdminOnly, isWebOnly } from "@/lib/server/surface";
import { TotpForm } from "@/components/admin/TotpForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin two-factor", robots: { index: false } };

/** Admins must turn on an authenticator app, and enter a code at least every 12 hours, to open /admin. */
export default async function TwoFactor({ searchParams }: { searchParams: Promise<{ setup?: string }> }) {
  if (isWebOnly()) notFound();
  const user = await requireUser();
  if (!user.isAdmin) redirect(isAdminOnly() ? "/login?error=admin" : "/app");
  if (user.totpEnabled && user.mfaFresh) redirect("/admin");
  const { setup } = await searchParams;
  const [u] = await (await db()).select({ totpSecret: tables.users.totpSecret }).from(tables.users).where(eq(tables.users.id, user.id));
  const settingUp = !user.totpEnabled && setup === "1" && u?.totpSecret;
  const secret = settingUp ? decryptSecret(u!.totpSecret!) : null;
  return (
    <main className="mx-auto max-w-md space-y-6 p-6">
      <h1 className="text-2xl font-bold">🛡 Admin two-factor / ការផ្ទៀងផ្ទាត់ពីរជំហាន</h1>
      {user.totpEnabled ? (
        <p className="text-muted">Enter the 6-digit code from your authenticator app. / បញ្ចូលលេខកូដ ៦ ខ្ទង់ពីកម្មវិធីផ្ទៀងផ្ទាត់។</p>
      ) : secret ? (
        <div className="card space-y-3 p-4">
          <p>1. Add this key to an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Aegis):</p>
          <code className="block break-all rounded bg-surface-2 p-3 text-lg tracking-widest" data-testid="totp-secret">{secret.match(/.{1,4}/g)!.join(" ")}</code>
          <details className="text-xs text-muted">
            <summary>otpauth:// link</summary>
            <code className="break-all">{otpauthUri(secret, user.email)}</code>
          </details>
          <p>2. Enter the 6-digit code it shows.</p>
        </div>
      ) : (
        <form action={startTotpSetup} className="card space-y-3 p-4">
          <p>Two-factor authentication is required for the admin console.</p>
          <button className="btn btn-primary w-full">Set up two-factor</button>
        </form>
      )}
      {user.totpEnabled || secret ? <TotpForm /> : null}
    </main>
  );
}
