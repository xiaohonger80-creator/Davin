import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull, tables, type DB } from "@kvaos/db";
import { assignableRoles, checkSeats, isRole, type Role } from "@kvaos/shared";
import { audit } from "./audit";
import { sendEmail } from "./email";

/** Workspace members, invites by email, and per-project guests (e.g. a client as Reviewer on one project). */
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const INVITE_DAYS = 7;

export const listMembers = (db: DB, workspaceId: string) =>
  db
    .select({ userId: tables.users.id, email: tables.users.email, name: tables.users.name, role: tables.workspaceMembers.role })
    .from(tables.workspaceMembers)
    .innerJoin(tables.users, eq(tables.users.id, tables.workspaceMembers.userId))
    .where(eq(tables.workspaceMembers.workspaceId, workspaceId));

export const listInvites = (db: DB, workspaceId: string) =>
  db.select({ id: tables.invites.id, email: tables.invites.email, role: tables.invites.role, projectId: tables.invites.projectId, expiresAt: tables.invites.expiresAt, createdAt: tables.invites.createdAt }).from(tables.invites).where(and(eq(tables.invites.workspaceId, workspaceId), isNull(tables.invites.acceptedAt)));

export type Actor = { id: string; email: string; role: string };

export const createInvite = async (db: DB, a: { workspaceId: string; plan: string; email: string; role: Role; projectId?: string | null; actor: Actor; baseUrl: string; workspaceName: string }) => {
  const email = a.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Invalid email");
  if (!assignableRoles(a.actor.role).includes(a.role)) throw new Error(`You can't invite someone as ${a.role}`);
  if (!a.projectId) {
    const members = await listMembers(db, a.workspaceId);
    if (members.some((m) => m.email === email)) throw new Error("Already a member");
    const pending = (await listInvites(db, a.workspaceId)).filter((i) => !i.projectId).length;
    const seats = checkSeats(a.plan, members.length + pending);
    if (!seats.ok) throw new Error(seats.message.en);
  }
  const token = randomBytes(24).toString("base64url");
  await db.insert(tables.invites).values({ id: sha(token), workspaceId: a.workspaceId, email, role: a.role, projectId: a.projectId ?? null, invitedBy: a.actor.id, expiresAt: new Date(Date.now() + INVITE_DAYS * 86400_000) });
  const link = `${a.baseUrl}/invite?token=${encodeURIComponent(token)}`;
  await sendEmail(db, {
    to: email,
    subject: `អញ្ជើញចូលរួម ${a.workspaceName} / Invitation to ${a.workspaceName}`,
    text: `${a.actor.email} invited you to "${a.workspaceName}" as ${a.role}${a.projectId ? " on one project" : ""}.\n${a.actor.email} បានអញ្ជើញអ្នកចូលរួម "${a.workspaceName}"។\n\n${link}\n\nThis link expires in ${INVITE_DAYS} days.`,
    tag: "invite",
  });
  await audit(db, { actorId: a.actor.id, actorEmail: a.actor.email, action: "member.invite", targetType: "invite", targetId: email, workspaceId: a.workspaceId, detail: { role: a.role, projectId: a.projectId ?? null } });
  return { link, token };
};

export const inviteInfo = async (db: DB, token: string) => {
  const [inv] = await db.select().from(tables.invites).where(eq(tables.invites.id, sha(token)));
  if (!inv || inv.acceptedAt || inv.expiresAt < new Date()) return null;
  const [ws] = await db.select({ name: tables.workspaces.name }).from(tables.workspaces).where(eq(tables.workspaces.id, inv.workspaceId));
  return { ...inv, workspaceName: ws?.name ?? "" };
};

/** The invite must be accepted by the account with the invited email (the link alone is not enough). */
export const acceptInvite = async (db: DB, token: string, user: { id: string; email: string }) => {
  const inv = await inviteInfo(db, token);
  if (!inv) throw new Error("This invite is invalid or has expired.");
  if (inv.email !== user.email.toLowerCase()) throw new Error(`This invite is for ${inv.email}. Sign in with that email.`);
  if (!isRole(inv.role)) throw new Error("Invalid role");
  await db.transaction(async (tx) => {
    if (inv.projectId) {
      await tx.insert(tables.projectMembers).values({ projectId: inv.projectId, userId: user.id, role: inv.role }).onConflictDoUpdate({ target: [tables.projectMembers.projectId, tables.projectMembers.userId], set: { role: inv.role } });
    } else {
      await tx.insert(tables.workspaceMembers).values({ workspaceId: inv.workspaceId, userId: user.id, role: inv.role }).onConflictDoUpdate({ target: [tables.workspaceMembers.workspaceId, tables.workspaceMembers.userId], set: { role: inv.role } });
    }
    await tx.update(tables.invites).set({ acceptedAt: new Date(), acceptedBy: user.id }).where(eq(tables.invites.id, inv.id));
    await audit(tx, { actorId: user.id, actorEmail: user.email, action: "member.join", targetType: inv.projectId ? "project" : "workspace", targetId: inv.projectId ?? inv.workspaceId, workspaceId: inv.workspaceId, detail: { role: inv.role } });
  });
  return { workspaceId: inv.workspaceId, projectId: inv.projectId, role: inv.role };
};

const ownerCount = async (db: DB, workspaceId: string) => (await listMembers(db, workspaceId)).filter((m) => m.role === "owner").length;

export const changeRole = async (db: DB, a: { workspaceId: string; userId: string; role: Role; actor: Actor }) => {
  const [m] = await db.select().from(tables.workspaceMembers).where(and(eq(tables.workspaceMembers.workspaceId, a.workspaceId), eq(tables.workspaceMembers.userId, a.userId)));
  if (!m) throw new Error("Not a member");
  if (m.role === "owner" && a.actor.role !== "owner") throw new Error("Only an owner can change an owner");
  if (a.role === "owner" ? a.actor.role !== "owner" : !assignableRoles(a.actor.role).includes(a.role)) throw new Error(`You can't make someone ${a.role}`);
  if (m.role === "owner" && a.role !== "owner" && (await ownerCount(db, a.workspaceId)) <= 1) throw new Error("A workspace needs at least one owner");
  await db.update(tables.workspaceMembers).set({ role: a.role }).where(and(eq(tables.workspaceMembers.workspaceId, a.workspaceId), eq(tables.workspaceMembers.userId, a.userId)));
  await audit(db, { actorId: a.actor.id, actorEmail: a.actor.email, action: "member.role", targetType: "user", targetId: a.userId, workspaceId: a.workspaceId, detail: { from: m.role, to: a.role } });
};

export const removeMember = async (db: DB, a: { workspaceId: string; userId: string; actor: Actor }) => {
  const [m] = await db.select().from(tables.workspaceMembers).where(and(eq(tables.workspaceMembers.workspaceId, a.workspaceId), eq(tables.workspaceMembers.userId, a.userId)));
  if (!m) throw new Error("Not a member");
  if (m.role === "owner" && (await ownerCount(db, a.workspaceId)) <= 1) throw new Error("A workspace needs at least one owner");
  if (m.role === "owner" && a.actor.role !== "owner") throw new Error("Only an owner can remove an owner");
  if (a.actor.id !== a.userId && !["owner", "admin"].includes(a.actor.role)) throw new Error("Not allowed");
  await db.delete(tables.workspaceMembers).where(and(eq(tables.workspaceMembers.workspaceId, a.workspaceId), eq(tables.workspaceMembers.userId, a.userId)));
  await db.update(tables.sessions).set({ workspaceId: null }).where(and(eq(tables.sessions.userId, a.userId), eq(tables.sessions.workspaceId, a.workspaceId)));
  await audit(db, { actorId: a.actor.id, actorEmail: a.actor.email, action: "member.remove", targetType: "user", targetId: a.userId, workspaceId: a.workspaceId, detail: { role: m.role } });
};

export const revokeInvite = async (db: DB, a: { workspaceId: string; inviteId: string; actor: Actor }) => {
  await db.delete(tables.invites).where(and(eq(tables.invites.workspaceId, a.workspaceId), eq(tables.invites.id, a.inviteId)));
  await audit(db, { actorId: a.actor.id, actorEmail: a.actor.email, action: "member.invite_revoke", targetType: "invite", targetId: a.inviteId.slice(0, 12), workspaceId: a.workspaceId });
};

/**
 * The role a user has on a project: their workspace role, else a per-project guest role, else null.
 * Used by every API check (apps/web/lib/server/guard.ts).
 */
export const projectRole = async (db: DB, projectId: string, userId: string): Promise<{ role: Role; workspaceId: string; via: "workspace" | "project" } | null> => {
  const [p] = await db.select({ workspaceId: tables.projects.workspaceId }).from(tables.projects).where(eq(tables.projects.id, projectId));
  if (!p) return null;
  const [m] = await db.select({ role: tables.workspaceMembers.role }).from(tables.workspaceMembers).where(and(eq(tables.workspaceMembers.workspaceId, p.workspaceId), eq(tables.workspaceMembers.userId, userId)));
  if (m && isRole(m.role)) return { role: m.role, workspaceId: p.workspaceId, via: "workspace" };
  const [g] = await db.select({ role: tables.projectMembers.role }).from(tables.projectMembers).where(and(eq(tables.projectMembers.projectId, projectId), eq(tables.projectMembers.userId, userId)));
  if (g && isRole(g.role)) return { role: g.role, workspaceId: p.workspaceId, via: "project" };
  return null;
};
