import Link from "next/link";
import { can } from "@kvaos/shared";
import { requireUser } from "@/lib/server/auth";
import { getLocale } from "@/lib/server/i18n";
import { db, desc, eq, tables } from "@/lib/server/db";
import { ApiForm } from "@/components/ui/ApiForm";
import { SettingsNav } from "@/components/SettingsNav";

export const dynamic = "force-dynamic";

const PROVIDERS = ["huggingface", "anthropic", "kiritts", "elevenlabs", "openai", "replicate", "fal"];

export default async function SecurityPage() {
  const user = await requireUser();
  const l = await getLocale();
  const k = (km: string, en: string) => (l === "km" ? km : en);
  const d = await db();
  const sessions = await d.select({ id: tables.sessions.id, createdAt: tables.sessions.createdAt, expiresAt: tables.sessions.expiresAt }).from(tables.sessions).where(eq(tables.sessions.userId, user.id)).orderBy(desc(tables.sessions.createdAt));
  const settings = can(user.role, "settings");
  const secrets = settings ? await d.select({ provider: tables.workspaceSecrets.provider, last4: tables.workspaceSecrets.last4, createdAt: tables.workspaceSecrets.createdAt }).from(tables.workspaceSecrets).where(eq(tables.workspaceSecrets.workspaceId, user.workspaceId)) : [];
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <SettingsNav active="security" l={l} />
      <h1 className="text-2xl font-bold">{k("សុវត្ថិភាព និងទិន្នន័យ", "Security and data")}</h1>

      <section className="card space-y-2 p-4">
        <h2 className="font-bold">{k("វគ្គចូលប្រើ", "Sessions")}</h2>
        <p className="text-sm text-muted">{sessions.length} {k("វគ្គសកម្ម", "active sessions")}. {k("ការលុបគណនីនឹងចាកចេញពីគ្រប់ឧបករណ៍។", "Deleting the account signs out every device.")}</p>
        {user.isAdmin ? <Link className="text-sm text-accent underline" href="/admin/2fa">{user.totpEnabled ? k("ការផ្ទៀងផ្ទាត់ពីរជំហាន៖ បើក", "Two-factor: on") : k("បើកការផ្ទៀងផ្ទាត់ពីរជំហាន (ចាំបាច់សម្រាប់អ្នកគ្រប់គ្រង)", "Turn on two-factor (required for admins)")}</Link> : null}
      </section>

      {settings ? (
        <section className="card space-y-3 p-4">
          <h2 className="font-bold">{k("គន្លឹះអ្នកផ្ដល់សេវារបស់អ្នក", "Your own provider keys")}</h2>
          <p className="text-sm text-muted">{k("គន្លឹះត្រូវអ៊ិនគ្រីបមុនរក្សាទុក ហើយបង្ហាញតែ ៤ តួចុងក្រោយ។", "Keys are encrypted before they are stored; only the last 4 characters are ever shown.")}</p>
          {secrets.length ? (
            <ul className="space-y-1 text-sm">
              {secrets.map((s) => (
                <li key={s.provider} className="flex items-center gap-2">
                  <span className="flex-1">{s.provider} · ••••{s.last4}</span>
                  <ApiForm endpoint="/api/secrets" body={{ action: "remove", provider: s.provider }} label={k("លុប", "Remove")} confirm={k("លុបគន្លឹះនេះ?", "Remove this key?")} />
                </li>
              ))}
            </ul>
          ) : null}
          <ApiForm endpoint="/api/secrets" body={{ action: "set" }} label={k("រក្សាទុក", "Save")} buttonClass="btn btn-primary" done={k("បានរក្សាទុក", "Saved")}>
            <select name="provider" className="input w-40" aria-label={k("អ្នកផ្ដល់", "Provider")}>{PROVIDERS.map((p) => <option key={p}>{p}</option>)}</select>
            <input name="key" type="password" autoComplete="off" required minLength={8} className="input w-64" placeholder={k("បិទភ្ជាប់គន្លឹះ", "Paste key")} aria-label={k("គន្លឹះ", "Key")} />
          </ApiForm>
        </section>
      ) : null}

      <section className="card space-y-2 p-4">
        <h2 className="font-bold">{k("នាំចេញទិន្នន័យរបស់អ្នក", "Export your data")}</h2>
        <p className="text-sm text-muted">{k("ឯកសារ ZIP នៃគណនី គម្រោង សមាសភាព ធនធាន និងបញ្ជីក្រេឌីត។", "A ZIP of your account, projects, compositions, assets and credit ledger.")}</p>
        <a href="/api/account" className="btn" download>{k("ទាញយក ZIP", "Download ZIP")}</a>
      </section>

      <section className="card space-y-3 border-danger/50 p-4">
        <h2 className="font-bold text-danger">{k("លុបគណនី", "Delete account")}</h2>
        <p className="text-sm text-muted">
          {k("គណនីនឹងត្រូវបិទភ្លាមៗ ហើយសម្អាតចេញជាអចិន្ត្រៃយ៍បន្ទាប់ពី ៣០ ថ្ងៃ។ ចូលគណនីវិញក្នុងរយៈពេលនោះ ដើម្បីបោះបង់។ កន្លែងធ្វើការដែលអ្នកជាម្ចាស់តែម្នាក់នឹងត្រូវលុបផងដែរ។", "Your account is closed now and permanently purged after 30 days. Sign in again within that time to cancel. Workspaces where you are the only owner are deleted too.")}
        </p>
        <ApiForm endpoint="/api/account" body={{ action: "delete" }} label={k("លុបគណនីរបស់ខ្ញុំ", "Delete my account")} buttonClass="btn border-danger text-danger" confirm={k("លុបគណនីនេះ? ទិន្នន័យនឹងត្រូវលុបជាអចិន្ត្រៃយ៍បន្ទាប់ពី ៣០ ថ្ងៃ។", "Delete this account? Data is permanently removed after 30 days.")}>
          <input name="password" type="password" required autoComplete="current-password" className="input w-48" placeholder={k("ពាក្យសម្ងាត់", "Password")} aria-label={k("ពាក្យសម្ងាត់", "Password")} />
          <input name="confirm" required pattern="DELETE" className="input w-32" placeholder="DELETE" aria-label={k("វាយ DELETE", "Type DELETE")} />
        </ApiForm>
      </section>
    </div>
  );
}
