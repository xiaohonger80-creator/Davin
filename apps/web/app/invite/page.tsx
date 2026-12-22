import Link from "next/link";
import { getDb } from "@kvaos/db";
import { inviteInfo } from "@kvaos/agent";
import { ROLE_LABELS, type Role } from "@kvaos/shared";
import { acceptInviteAction, logout } from "@/app/actions";
import { getCurrentUser } from "@/lib/server/auth";
import { getLocale } from "@/lib/server/i18n";
import { AuthShell } from "@/components/AuthShell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invitation — Davin", robots: { index: false } };

export default async function InvitePage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token = "", error } = await searchParams;
  const l = await getLocale();
  const k = (km: string, en: string) => (l === "km" ? km : en);
  const inv = token ? await inviteInfo(await getDb(), token) : null;
  const user = await getCurrentUser();
  const back = `/invite?token=${encodeURIComponent(token)}`;
  if (!inv) {
    return (
      <AuthShell title={k("ការអញ្ជើញមិនត្រឹមត្រូវ", "Invitation not valid")} tagline={k("តំណនេះផុតកំណត់ ឬត្រូវបានប្រើរួចហើយ។", "This link has expired or was already used.")} locale={l} back={back}>
        <Link href="/app" className="btn w-full">{k("ទៅកម្មវិធី", "Go to the app")}</Link>
      </AuthShell>
    );
  }
  const role = ROLE_LABELS[inv.role as Role]?.[l] ?? inv.role;
  return (
    <AuthShell title={k(`ចូលរួម ${inv.workspaceName}`, `Join ${inv.workspaceName}`)} tagline={k(`អ្នកត្រូវបានអញ្ជើញជា ${role}`, `You are invited as ${role}`)} locale={l} back={back}>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      {!user ? (
        <div className="space-y-3">
          <p className="text-sm text-muted">{k(`ការអញ្ជើញនេះសម្រាប់ ${inv.email}`, `This invitation is for ${inv.email}`)}</p>
          <Link className="btn btn-primary w-full" href={`/signup?invite=${encodeURIComponent(token)}&email=${encodeURIComponent(inv.email)}`}>{k("បង្កើតគណនី", "Create an account")}</Link>
          <Link className="btn w-full" href={`/login?next=${encodeURIComponent(back)}`}>{k("ខ្ញុំមានគណនីរួចហើយ", "I already have an account")}</Link>
        </div>
      ) : user.email.toLowerCase() !== inv.email ? (
        <div className="space-y-3">
          <p className="text-sm text-warning">{k(`អ្នកបានចូលជា ${user.email}។ ការអញ្ជើញនេះសម្រាប់ ${inv.email}។`, `You are signed in as ${user.email}. This invitation is for ${inv.email}.`)}</p>
          <form action={logout}><button className="btn w-full">{k("ចាកចេញ ហើយចូលដោយគណនីផ្សេង", "Sign out and use the other account")}</button></form>
        </div>
      ) : (
        <form action={acceptInviteAction}>
          <input type="hidden" name="token" value={token} />
          <button className="btn btn-primary w-full">{k("ទទួលយកការអញ្ជើញ", "Accept invitation")}</button>
        </form>
      )}
    </AuthShell>
  );
}
