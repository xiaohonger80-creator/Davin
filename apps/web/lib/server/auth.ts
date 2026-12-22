import "server-only";
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { sendEmail, projectRole } from "@kvaos/agent";
import type { PlanId, Role } from "@kvaos/shared";
import { db, tables, eq, and, newId } from "./db";
import { isAdminOnly, isWebOnly } from "./surface";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const SESSION_COOKIE = isAdminOnly() ? "kvaos_admin_session" : "kvaos_session";
const SESSION_DAYS = 30;
/** Admin pages need a 2FA check within this window. */
export const ADMIN_MFA_HOURS = 12;

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
};

export const verifyPassword = async (password: string, stored: string): Promise<boolean> => {
  const [algo, saltB64, keyB64] = stored.split("$");
  if (algo !== "scrypt" || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
};

export const appUrl = async () => {
  if (process.env.KVAOS_APP_URL) return process.env.KVAOS_APP_URL.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  return `${h.get("x-forwarded-proto") ?? "http"}://${host}`;
};

export const createSession = async (userId: string) => {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await (await db()).insert(tables.sessions).values({ id: sha256(token), userId, expiresAt });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
};

export const destroySession = async () => {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await (await db()).delete(tables.sessions).where(eq(tables.sessions.id, sha256(token)));
  jar.delete(SESSION_COOKIE);
};

export const sessionId = async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? sha256(token) : null;
};

export type CurrentUser = {
  id: string;
  email: string;
  name: string;
  verified: boolean;
  /** Active workspace (the session's choice, else the first membership). "" for a guest with no workspace. */
  workspaceId: string;
  workspaceName: string;
  role: Role | null;
  plan: PlanId;
  workspaceSuspended: boolean;
  workspaces: Array<{ id: string; name: string; role: string }>;
  isAdmin: boolean;
  totpEnabled: boolean;
  /** This session passed 2FA within ADMIN_MFA_HOURS. */
  mfaFresh: boolean;
  onboarded: boolean;
  deleteRequested: boolean;
};

export const getCurrentUser = async (): Promise<CurrentUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const d = await db();
  const rows = await d
    .select({ user: tables.users, session: tables.sessions })
    .from(tables.sessions)
    .innerJoin(tables.users, eq(tables.users.id, tables.sessions.userId))
    .where(eq(tables.sessions.id, sha256(token)))
    .limit(1);
  const row = rows[0];
  if (!row || row.session.expiresAt < new Date()) return null;
  if (row.user.suspendedAt) return null;
  // Bootstrap platform admins from KVAOS_ADMIN_EMAILS (comma-separated), only for verified emails.
  // They still need two-factor before /admin opens.
  if (!row.user.isAdmin && row.user.emailVerifiedAt && adminEmails().includes(row.user.email.toLowerCase())) {
    await d.update(tables.users).set({ isAdmin: true }).where(eq(tables.users.id, row.user.id));
    row.user.isAdmin = true;
  }
  const memberships = await d
    .select({ id: tables.workspaces.id, name: tables.workspaces.name, role: tables.workspaceMembers.role, plan: tables.workspaces.plan, suspendedAt: tables.workspaces.suspendedAt })
    .from(tables.workspaceMembers)
    .innerJoin(tables.workspaces, eq(tables.workspaces.id, tables.workspaceMembers.workspaceId))
    .where(eq(tables.workspaceMembers.userId, row.user.id));
  memberships.sort((a, b) => (a.role === "owner" ? -1 : 0) - (b.role === "owner" ? -1 : 0));
  const active = memberships.find((m) => m.id === row.session.workspaceId) ?? memberships[0];
  return {
    id: row.user.id,
    email: row.user.email,
    name: row.user.name,
    verified: !!row.user.emailVerifiedAt,
    workspaceId: active?.id ?? "",
    workspaceName: active?.name ?? "",
    role: (active?.role as Role) ?? null,
    plan: ((active?.plan as PlanId) ?? "free"),
    workspaceSuspended: !!active?.suspendedAt,
    workspaces: memberships.map((m) => ({ id: m.id, name: m.name, role: m.role })),
    isAdmin: row.user.isAdmin,
    totpEnabled: !!row.user.totpEnabledAt,
    mfaFresh: !!row.session.mfaAt && Date.now() - +row.session.mfaAt < ADMIN_MFA_HOURS * 3600_000,
    onboarded: !!row.user.onboardedAt,
    deleteRequested: !!row.user.deleteRequestedAt,
  };
};

export const requireUser = async (): Promise<CurrentUser> => {
  const u = await getCurrentUser();
  if (!u) redirect("/login");
  return u;
};

const adminEmails = () => (process.env.KVAOS_ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

/** Platform admins with a fresh 2FA check; everyone else is sent away. */
export const requireAdmin = async (): Promise<CurrentUser> => {
  if (isWebOnly()) notFound();
  const u = await requireUser();
  if (!u.isAdmin) redirect(isAdminOnly() ? "/login?error=admin" : "/app");
  if (!u.totpEnabled || !u.mfaFresh) redirect("/admin/2fa");
  return u;
};

/** Returns the project and the user's role on it (workspace member or per-project guest), else null. */
export const getProjectForUser = async (projectId: string, user: CurrentUser) => {
  const d = await db();
  const r = await projectRole(d, projectId, user.id);
  if (!r) return null;
  const [project] = await d.select().from(tables.projects).where(eq(tables.projects.id, projectId)).limit(1);
  return project ? Object.assign(project, { role: r.role, via: r.via }) : null;
};

/** Creates a one-time email token and sends it (Resend/Postmark, or the dev outbox locally). */
export const sendEmailLink = async (userId: string, to: string, purpose: "verify" | "magic") => {
  const token = randomBytes(24).toString("base64url");
  const d = await db();
  await d.insert(tables.emailTokens).values({
    id: sha256(token),
    userId,
    purpose,
    expiresAt: new Date(Date.now() + (purpose === "verify" ? 48 : 0.5) * 3600_000),
  });
  const link = `${await appUrl()}/verify?token=${encodeURIComponent(token)}`;
  const subject = purpose === "verify" ? "សូមស្វាគមន៍មកកាន់ Davin — បញ្ជាក់អ៊ីមែលរបស់អ្នក / Welcome to Davin — verify your email" : "Davin: តំណចូលគណនី / Your sign-in link";
  const text =
    purpose === "verify"
      ? `សូមស្វាគមន៍មកកាន់ Davin! ខ្ញុំជាជំនួយការ AI ដែលនឹងជួយអ្នកបង្កើតវីដេអូខ្មែរ។\nសូមចុចតំណនេះ ដើម្បីបញ្ជាក់អ៊ីមែលរបស់អ្នក។\n\nWelcome to Davin! I'm the AI producer who will help you make Khmer videos.\nClick to verify your email (valid 48 hours):\n\n${link}`
      : `តំណចូលគណនី (មានសុពលភាព ៣០ នាទី)។\nYour sign-in link (valid 30 minutes):\n\n${link}\n\nIf you did not ask for it, ignore this email.`;
  await sendEmail(d, { to, subject, text, tag: purpose });
  if (process.env.NODE_ENV !== "production") console.log(`[mail] ${subject} → ${to}`);
};

export const consumeEmailToken = async (token: string) => {
  const d = await db();
  const rows = await d.select().from(tables.emailTokens).where(eq(tables.emailTokens.id, sha256(token))).limit(1);
  const t = rows[0];
  if (!t || t.usedAt || t.expiresAt < new Date()) return null;
  await d.update(tables.emailTokens).set({ usedAt: new Date() }).where(and(eq(tables.emailTokens.id, t.id)));
  await d.update(tables.users).set({ emailVerifiedAt: new Date() }).where(eq(tables.users.id, t.userId));
  return t;
};

export const newWorkspaceId = () => newId("ws");
