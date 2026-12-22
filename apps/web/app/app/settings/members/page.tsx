import { getDb } from "@kvaos/db";
import { listInvites, listMembers } from "@kvaos/agent";
import { assignableRoles, can, PLANS, ROLE_LABELS, type Role } from "@kvaos/shared";
import { requireUser } from "@/lib/server/auth";
import { getLocale } from "@/lib/server/i18n";
import { ApiForm } from "@/components/ui/ApiForm";
import { SettingsNav } from "@/components/SettingsNav";

export const dynamic = "force-dynamic";

export default async function MembersPage() {
  const user = await requireUser();
  const l = await getLocale();
  const db = await getDb();
  const members = await listMembers(db, user.workspaceId);
  const manage = can(user.role, "members");
  const invites = manage ? await listInvites(db, user.workspaceId) : [];
  const roles = assignableRoles(user.role);
  const seats = PLANS[user.plan].seats;
  const k = (km: string, en: string) => (l === "km" ? km : en);
  const label = (r: string) => ROLE_LABELS[r as Role]?.[l] ?? r;
  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <SettingsNav active="members" l={l} />
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-2xl font-bold">{k("សមាជិកក្រុម", "Team members")} · {user.workspaceName}</h1>
        <p className="text-sm text-muted">{members.length + invites.length}/{seats} {k("កៅអី", "seats")} ({PLANS[user.plan].name[l]})</p>
      </div>
      <ul className="card divide-y divide-line">
        {members.map((m) => (
          <li key={m.userId} className="flex flex-wrap items-center gap-3 p-3">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{m.name} {m.userId === user.id ? <span className="text-xs text-muted">({k("អ្នក", "you")})</span> : null}</p>
              <p className="truncate text-sm text-muted">{m.email}</p>
            </div>
            {manage && m.userId !== user.id && roles.length ? (
              <ApiForm endpoint="/api/team" body={{ action: "role", userId: m.userId }} label={k("រក្សាទុក", "Save")}>
                <select name="role" defaultValue={m.role} className="input w-40 py-1" aria-label={k("តួនាទី", "Role")}>
                  {[...new Set([m.role, ...roles])].map((r) => <option key={r} value={r}>{label(r)}</option>)}
                </select>
              </ApiForm>
            ) : (
              <span className="rounded bg-surface-2 px-2 py-1 text-sm">{label(m.role)}</span>
            )}
            {(manage && m.userId !== user.id) || (m.userId === user.id && m.role !== "owner") ? (
              <ApiForm endpoint="/api/team" body={{ action: "remove", userId: m.userId }} label={m.userId === user.id ? k("ចាកចេញ", "Leave") : k("ដកចេញ", "Remove")} confirm={k("ប្រាកដទេ?", "Are you sure?")} buttonClass="btn text-danger" />
            ) : null}
          </li>
        ))}
      </ul>
      {manage ? (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">{k("អញ្ជើញសមាជិក", "Invite someone")}</h2>
          {seats <= 1 ? (
            <p className="text-sm text-muted">{k("គម្រោងនេះមានកៅអីតែ ១។ ដំឡើងទៅ Pro ឬ Studio ដើម្បីធ្វើការជាក្រុម។", "This plan has 1 seat. Upgrade to Pro or Studio to work as a team.")}</p>
          ) : null}
          <ApiForm endpoint="/api/team" body={{ action: "invite" }} label={k("ផ្ញើការអញ្ជើញ", "Send invite")} buttonClass="btn btn-primary" done={k("បានផ្ញើ", "Sent")}>
            <input name="email" type="email" required placeholder="name@example.com" className="input w-64" aria-label={k("អ៊ីមែល", "Email")} />
            <select name="role" defaultValue="editor" className="input w-40" aria-label={k("តួនាទី", "Role")}>
              {roles.filter((r) => r !== "owner").map((r) => <option key={r} value={r}>{label(r)}</option>)}
            </select>
          </ApiForm>
          <p className="text-xs text-muted">{k("អ្នកពិនិត្យ៖ មើល បញ្ចេញមតិ និងយល់ព្រម ប៉ុន្តែមិនអាចបញ្ចេញ ឬចំណាយក្រេឌីតទេ។", "Reviewer: can view, comment and approve, but cannot render or spend credits.")}</p>
          {invites.length ? (
            <ul className="card divide-y divide-line">
              {invites.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                  <span className="flex-1">{i.email} · {label(i.role)} · {k("ផុតកំណត់", "expires")} {new Date(i.expiresAt).toLocaleDateString()}</span>
                  <ApiForm endpoint="/api/team" body={{ action: "revoke", inviteId: i.id }} label={k("ដកវិញ", "Revoke")} />
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
