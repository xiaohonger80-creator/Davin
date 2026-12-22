import { z } from "zod";
import { getDb } from "@kvaos/db";
import { changeRole, createInvite, listInvites, listMembers, removeMember, revokeInvite } from "@kvaos/agent";
import { assignableRoles, PLANS } from "@kvaos/shared";
import { appUrl, getProjectForUser } from "@/lib/server/auth";
import { guardWorkspace } from "@/lib/server/guard";

export const dynamic = "force-dynamic";

export async function GET() {
  const g = await guardWorkspace("view");
  if (g.error) return g.error;
  const db = await getDb();
  const canManage = g.user.role === "owner" || g.user.role === "admin";
  return Response.json({
    members: await listMembers(db, g.user.workspaceId),
    invites: canManage ? await listInvites(db, g.user.workspaceId) : [],
    me: { id: g.user.id, role: g.user.role },
    assignable: assignableRoles(g.user.role),
    seats: PLANS[g.user.plan].seats,
    plan: g.user.plan,
  });
}

const Role = z.enum(["owner", "admin", "editor", "reviewer", "viewer"]);
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("invite"), email: z.string().trim().email().max(200), role: Role, projectId: z.string().max(40).optional() }),
  z.object({ action: z.literal("role"), userId: z.string().min(1), role: Role }),
  z.object({ action: z.literal("remove"), userId: z.string().min(1) }),
  z.object({ action: z.literal("revoke"), inviteId: z.string().min(1) }),
]);

export async function POST(req: Request) {
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues.map((i) => i.message).join("; ") }, { status: 400 });
  // Leaving a workspace yourself only needs membership; everything else needs the members permission.
  const g = await guardWorkspace(p.data.action === "remove" ? "view" : "members");
  if (g.error) return g.error;
  const actor = { id: g.user.id, email: g.user.email, role: g.user.role ?? "" };
  if (p.data.action === "remove" && p.data.userId !== g.user.id && !["owner", "admin"].includes(actor.role)) return Response.json({ error: "Not allowed" }, { status: 403 });
  const db = await getDb();
  try {
    const b = p.data;
    if (b.action === "invite") {
      if (b.projectId && !(await getProjectForUser(b.projectId, g.user))) return Response.json({ error: "Not found" }, { status: 404 });
      if (b.role === "owner") return Response.json({ error: "Invite as admin, then hand over ownership" }, { status: 400 });
      await createInvite(db, { workspaceId: g.user.workspaceId, plan: g.user.plan, email: b.email, role: b.role, projectId: b.projectId, actor, baseUrl: await appUrl(), workspaceName: g.user.workspaceName });
    } else if (b.action === "role") await changeRole(db, { workspaceId: g.user.workspaceId, userId: b.userId, role: b.role, actor });
    else if (b.action === "remove") await removeMember(db, { workspaceId: g.user.workspaceId, userId: b.userId, actor });
    else await revokeInvite(db, { workspaceId: g.user.workspaceId, inviteId: b.inviteId, actor });
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}