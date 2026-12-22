"use server";

import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { isLocale } from "@kvaos/ui";
import { acceptInvite, audit, cancelDeletion, isFlagOn, isLocked, LOCKOUT, passwordProblem, recordLoginFailure, recordLoginSuccess, sendEmail, decryptSecret, encryptSecret, newTotpSecret, rateLimit, track, verifyTotp } from "@kvaos/agent";
import { can, checkProjectLimit, PLANS } from "@kvaos/shared";
import {
  createSession,
  destroySession,
  getCurrentUser,
  hashPassword,
  requireUser,
  sendEmailLink,
  sessionId,
  verifyPassword,
} from "@/lib/server/auth";
import { db, tables, eq, newId } from "@/lib/server/db";
import { ipFromHeaders } from "@/lib/server/guard";
import { defaultHome, isAdminOnly, isWebOnly } from "@/lib/server/surface";
import { ledger } from "@kvaos/db";
import { createProject, createProjectFromTemplate } from "@/lib/server/projects";

export type FormState = { error?: string; ok?: string } | undefined;

const ip = async () => ipFromHeaders(await headers());
const consented = async () => (await cookies()).get("kvaos_consent")?.value === "yes";
/** Sign-in, sign-up, magic links and 2FA: 10 tries a minute per IP. */
const authLimited = async (what: string) => !(await rateLimit("auth", `${what}:${await ip()}`)).ok;
const TOO_MANY = "Too many attempts. Wait a minute. / ព្យាយាមច្រើនពេក សូមរង់ចាំមួយនាទី។";
const safeBack = (v: unknown, fallback?: string) => {
  const s = String(v ?? "");
  return s.startsWith("/") && !s.startsWith("//") ? s : (fallback ?? defaultHome());
};

const SignupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(10, "Password must be at least 10 characters / យ៉ាងតិច ១០ តួ").max(200),
  terms: z.literal("on", { errorMap: () => ({ message: "Please accept the Terms and Privacy Policy / សូមយល់ព្រមលក្ខខណ្ឌ" }) }),
});

export async function signup(_: FormState, form: FormData): Promise<FormState> {
  if (await authLimited("signup")) return { error: TOO_MANY };
  if (!(await isFlagOn("signups"))) return { error: "Sign-ups are closed for now. Please try again later. / ការចុះឈ្មោះត្រូវបានបិទជាបណ្ដោះអាសន្ន។" };
  const parsed = SignupSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const { name, email, password } = parsed.data;
  const weak = passwordProblem(password, email);
  if (weak) return { error: weak };
  const d = await db();
  const exists = await d.select({ id: tables.users.id }).from(tables.users).where(eq(tables.users.email, email)).limit(1);
  if (exists.length) return { error: "This email is already registered / អ៊ីមែលនេះបានចុះឈ្មោះរួចហើយ" };
  const userId = newId("usr");
  const workspaceId = newId("ws");
  const locale = (await cookies()).get("lang")?.value === "en" ? "en" : "km";
  await d.insert(tables.users).values({ id: userId, email, name, locale, passwordHash: await hashPassword(password) });
  await d.insert(tables.workspaces).values({ id: workspaceId, name: `${name}'s workspace`, plan: "free" });
  // Free plan: its monthly credits as a welcome grant (paid plans add theirs on each paid invoice).
  await ledger.grant(d, workspaceId, PLANS.free.monthlyCredits, "Welcome credits (Free plan)");
  await d.insert(tables.workspaceMembers).values({ workspaceId, userId, role: "owner" });
  await sendEmailLink(userId, email, "verify");
  await createSession(userId);
  void track("signup", userId, {}, await consented());
  const invite = String(form.get("invite") ?? "");
  const template = String(form.get("template") ?? "").replace(/[^a-z0-9_-]/gi, "");
  if (isAdminOnly()) redirect("/admin");
  redirect(invite ? `/invite?token=${encodeURIComponent(invite)}` : `/onboarding${template ? `?template=${template}` : ""}`);
}

const LoginSchema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });
const BAD_LOGIN = "Invalid email or password / អ៊ីមែល ឬពាក្យសម្ងាត់មិនត្រឹមត្រូវ";
const LOCKED = "Too many wrong passwords. Sign-in is paused for 15 minutes, or use an email link. / ពាក្យសម្ងាត់ខុសច្រើនដង សូមរង់ចាំ ១៥ នាទី ឬប្រើតំណអ៊ីមែល។";

export async function login(_: FormState, form: FormData): Promise<FormState> {
  if (await authLimited("login")) return { error: TOO_MANY };
  const parsed = LoginSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: BAD_LOGIN };
  const d = await db();
  const rows = await d.select().from(tables.users).where(eq(tables.users.email, parsed.data.email)).limit(1);
  const user = rows[0];
  // Same message and similar work whether the email exists or not.
  const ok = user ? await verifyPassword(parsed.data.password, user.passwordHash) : await verifyPassword("x", "scrypt$AAAA$AAAA").catch(() => false);
  // Account lockout: 10 wrong passwords in 15 min lock the account for 15 min, even across many IPs.
  // While locked, even the right password is refused with the same message (no oracle for the attacker).
  if (user && isLocked(user)) {
    await audit(d, { actorId: user.id, actorEmail: user.email, action: "auth.login_locked", ip: await ip() });
    return { error: LOCKED };
  }
  if (!user || !ok) {
    if (user) {
      const s = await recordLoginFailure(user);
      if (s.lockedNow) {
        await audit(d, { actorId: user.id, actorEmail: user.email, action: "auth.account_locked", ip: await ip(), detail: { minutes: LOCKOUT.lockMin } });
        void sendEmail(d, {
          to: user.email,
          subject: "Your account was locked for 15 minutes / គណនីរបស់អ្នកត្រូវបានចាក់សោ ១៥ នាទី",
          text: `There were ${LOCKOUT.maxFailures} wrong password attempts on your Davin account, so sign-in is paused for ${LOCKOUT.lockMin} minutes.\nIf this was not you, sign in with an email link afterwards and turn on two-factor authentication.\n\nមានការព្យាយាមបញ្ចូលពាក្យសម្ងាត់ខុស ${LOCKOUT.maxFailures} ដង ដូច្នេះការចូលត្រូវបានផ្អាក ${LOCKOUT.lockMin} នាទី។`,
          tag: "security",
        }).catch(() => {});
        return { error: LOCKED };
      }
    }
    return { error: BAD_LOGIN };
  }
  if (user.suspendedAt) return { error: "This account is suspended. Contact support. / គណនីនេះត្រូវបានផ្អាក។" };
  if (user.failedLogins || user.firstFailedAt) await recordLoginSuccess(user.id);
  await createSession(user.id);
  // Signing in during the 30-day grace period keeps the account.
  if (user.deleteRequestedAt) await cancelDeletion(d, user.id);
  redirect(safeBack(form.get("next")));
}

export async function requestMagicLink(_: FormState, form: FormData): Promise<FormState> {
  if (await authLimited("magic")) return { error: TOO_MANY };
  const email = z.string().trim().toLowerCase().email().safeParse(form.get("email"));
  if (!email.success) return { error: "Invalid email / អ៊ីមែលមិនត្រឹមត្រូវ" };
  const d = await db();
  const rows = await d.select().from(tables.users).where(eq(tables.users.email, email.data)).limit(1);
  if (rows[0] && !rows[0].suspendedAt) await sendEmailLink(rows[0].id, rows[0].email, "magic");
  // Do not reveal whether the account exists.
  return { ok: "If the account exists, a sign-in link was sent / ប្រសិនបើគណនីមាន តំណត្រូវបានផ្ញើ" };
}

export async function logout() {
  await destroySession();
  redirect("/login");
}

export async function resendVerification() {
  const user = await requireUser();
  if (!user.verified) await sendEmailLink(user.id, user.email, "verify");
  redirect(isAdminOnly() ? "/login?error=admin" : "/app?resent=1");
}

export async function setLanguage(form: FormData) {
  const lang = form.get("lang");
  if (isLocale(lang)) (await cookies()).set("lang", lang, { path: "/", maxAge: 365 * 86400, sameSite: "lax" });
  redirect(safeBack(form.get("back")));
}

/** Analytics consent (PostHog). Only "yes" turns tracking on; the default is off. */
export async function setConsent(form: FormData) {
  const v = form.get("consent") === "yes" ? "yes" : "no";
  (await cookies()).set("kvaos_consent", v, { path: "/", maxAge: 365 * 86400, sameSite: "lax" });
  redirect(safeBack(form.get("back"), "/"));
}

const projectLimitError = async (user: { workspaceId: string; plan: string }) => {
  const d = await db();
  const n = (await d.select({ id: tables.projects.id }).from(tables.projects).where(eq(tables.projects.workspaceId, user.workspaceId))).length;
  const c = checkProjectLimit(user.plan, n);
  return c.ok ? null : `${c.message.en} / ${c.message.km}`;
};

export async function newProject(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!can(user.role, "edit")) return { error: "Your role can't create projects / តួនាទីរបស់អ្នកមិនអាចបង្កើតគម្រោងបានទេ" };
  const title = z.string().trim().min(1).max(120).safeParse(form.get("title"));
  if (!title.success) return { error: "Please enter a project name / សូមបញ្ចូលឈ្មោះគម្រោង" };
  const limit = await projectLimitError(user);
  if (limit) return { error: limit };
  const id = await createProject({ workspaceId: user.workspaceId, title: title.data, withDemo: form.get("demo") === "on" });
  redirect(`/app/p/${id}`);
}

/** "Use this template" (gallery, onboarding): a new project from a free template. */
export async function createFromTemplate(_: FormState, form: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  const template = String(form.get("template") ?? "").replace(/[^a-z0-9_-]/gi, "");
  if (!user) redirect(`/signup?template=${template}`);
  if (!can(user.role, "edit")) return { error: "Your role can't create projects" };
  const limit = await projectLimitError(user);
  if (limit) return { error: limit };
  const title = z.string().trim().max(120).safeParse(form.get("title"));
  const id = await createProjectFromTemplate({ workspaceId: user.workspaceId, template, title: title.success ? title.data : "", brand: String(form.get("brand") ?? "") });
  if (!user.onboarded) await (await db()).update(tables.users).set({ onboardedAt: new Date() }).where(eq(tables.users.id, user.id));
  void track("template_used", user.id, { template }, await consented());
  redirect(`/app/p/${id}${form.get("guided") === "1" ? "?guided=1" : ""}`);
}

/** Plain form version (no client JS): errors come back as ?error= on the start page. */
export async function startTemplate(form: FormData) {
  const r = await createFromTemplate(undefined, form);
  if (r?.error) redirect(`/start?template=${encodeURIComponent(String(form.get("template") ?? ""))}&error=${encodeURIComponent(r.error)}`);
}

export async function switchWorkspace(form: FormData) {
  const user = await requireUser();
  const ws = String(form.get("workspaceId") ?? "");
  if (!user.workspaces.some((w) => w.id === ws)) redirect("/app");
  const sid = await sessionId();
  if (sid) await (await db()).update(tables.sessions).set({ workspaceId: ws }).where(eq(tables.sessions.id, sid));
  redirect("/app");
}

const OnboardingSchema = z.object({
  locale: z.enum(["km", "en"]),
  useCase: z.enum(["business", "creator", "teacher", "farmer", "ngo", "agency", "other"]),
  brandName: z.string().trim().max(80).optional(),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().or(z.literal("")),
  brandFont: z.enum(["Kantumruy Pro", "Noto Sans Khmer", "Battambang", "Moul", "Inter"]).optional(),
});

/** Onboarding steps 1–2: language, use, and an optional brand kit (saved as workspace memory for Davin). */
export async function saveOnboarding(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const p = OnboardingSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Invalid input" };
  const d = await db();
  await d.update(tables.users).set({ locale: p.data.locale, useCase: p.data.useCase }).where(eq(tables.users.id, user.id));
  (await cookies()).set("lang", p.data.locale, { path: "/", maxAge: 365 * 86400, sameSite: "lax" });
  if (can(user.role, "edit") && (p.data.brandName || p.data.brandColor)) {
    const { saveMemory } = await import("@kvaos/agent");
    const brand = [p.data.brandName && `name: ${p.data.brandName}`, p.data.brandColor && `color: ${p.data.brandColor}`, p.data.brandFont && `font: ${p.data.brandFont}`].filter(Boolean).join(", ");
    await saveMemory({ workspaceId: user.workspaceId, scope: "workspace", kind: "brand", key: "brand_kit", value: brand }).catch(() => null);
  }
  return { ok: "saved" };
}

export async function finishOnboarding(form: FormData) {
  const user = await requireUser();
  await (await db()).update(tables.users).set({ onboardedAt: new Date() }).where(eq(tables.users.id, user.id));
  void track("onboarding_done", user.id, {}, await consented());
  redirect(safeBack(form.get("next")));
}

export async function acceptInviteAction(form: FormData) {
  const user = await requireUser();
  const token = String(form.get("token") ?? "");
  const r = await acceptInvite(await db(), token, user).catch((e: Error) => ({ error: e.message }));
  if ("error" in r) redirect(`/invite?token=${encodeURIComponent(token)}&error=${encodeURIComponent(r.error)}`);
  const sid = await sessionId();
  if (sid && !r.projectId) await (await db()).update(tables.sessions).set({ workspaceId: r.workspaceId }).where(eq(tables.sessions.id, sid));
  // Invited people join someone else's work: no personal onboarding in their way.
  if (!user.onboarded) await (await db()).update(tables.users).set({ onboardedAt: new Date() }).where(eq(tables.users.id, user.id));
  redirect(r.projectId ? `/app/p/${r.projectId}` : "/app");
}

/* ---------------- admin two-factor ---------------- */

/** Step 1: a new secret (encrypted at rest), shown once as a QR code / text. */
export async function startTotpSetup() {
  if (isWebOnly()) notFound();
  const user = await requireUser();
  if (!user.isAdmin) redirect(isAdminOnly() ? "/login?error=admin" : "/app");
  if (user.totpEnabled) redirect("/admin/2fa");
  await (await db()).update(tables.users).set({ totpSecret: encryptSecret(newTotpSecret()), totpLastStep: null }).where(eq(tables.users.id, user.id));
  redirect("/admin/2fa?setup=1");
}

/** Step 2 (and every admin sign-in): a 6-digit code marks this session as 2FA-checked. */
export async function verifyTotpAction(_: FormState, form: FormData): Promise<FormState> {
  if (isWebOnly()) return { error: "Not found" };
  const user = await requireUser();
  if (!user.isAdmin) return { error: "Admins only" };
  if (await authLimited(`totp:${user.id}`)) return { error: TOO_MANY };
  const d = await db();
  const [u] = await d.select().from(tables.users).where(eq(tables.users.id, user.id));
  if (!u?.totpSecret) return { error: "Start the setup first" };
  const step = verifyTotp(decryptSecret(u.totpSecret), String(form.get("code") ?? ""), { lastStep: u.totpLastStep });
  if (step === null) {
    await audit(d, { actorId: user.id, actorEmail: user.email, action: "admin.mfa_failed", ip: await ip() });
    return { error: "Wrong or expired code / លេខកូដមិនត្រឹមត្រូវ" };
  }
  await d.update(tables.users).set({ totpLastStep: step, totpEnabledAt: u.totpEnabledAt ?? new Date() }).where(eq(tables.users.id, user.id));
  const sid = await sessionId();
  if (sid) await d.update(tables.sessions).set({ mfaAt: new Date() }).where(eq(tables.sessions.id, sid));
  await audit(d, { actorId: user.id, actorEmail: user.email, action: u.totpEnabledAt ? "admin.mfa_ok" : "admin.mfa_enabled", ip: await ip() });
  redirect("/admin");
}
