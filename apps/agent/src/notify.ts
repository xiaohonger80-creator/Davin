import { and, desc, eq, getDb, inArray, isNull, newId, tables } from "@kvaos/db";
import { sendEmail } from "./platform/email";

/**
 * Notifications (Phase 6): in-app always; email to members who keep it on (the dev outbox `dev_emails` until a mail
 * provider is configured); Telegram when TELEGRAM_BOT_TOKEN is set and the member saved a chat id.
 * Kinds: plan_ready, render_done, render_failed, budget_80, comment, review, published, publish_failed, payment_failed.
 * Phase 7: email goes through platform/email (Resend/Postmark, else the dev outbox); `roles` limits who is told.
 */

export const NOTIFY_KINDS = ["plan_ready", "render_done", "render_failed", "budget_80", "comment", "review", "published", "publish_failed", "payment_failed"] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];
export type NotifyInput = { workspaceId: string; projectId?: string; userId?: string; kind: NotifyKind; title: string; body?: string; link?: string; roles?: string[] };
export type NotifyDeps = { telegram?: (chatId: string, text: string) => Promise<void>; baseUrl?: string };

const telegramSend = async (chatId: string, text: string) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return;
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error(`Telegram ${r.status}`);
};

export const notify = async (n: NotifyInput, deps: NotifyDeps = {}) => {
  const db = await getDb();
  const members = n.userId
    ? [{ userId: n.userId }]
    : await db.select({ userId: tables.workspaceMembers.userId, role: tables.workspaceMembers.role }).from(tables.workspaceMembers).where(eq(tables.workspaceMembers.workspaceId, n.workspaceId));
  const ids = members.filter((m) => !n.roles || !("role" in m) || n.roles.includes(String(m.role))).map((m) => m.userId);
  const users = ids.length ? await db.select({ id: tables.users.id, email: tables.users.email }).from(tables.users).where(inArray(tables.users.id, ids)) : [];
  const settings = ids.length ? await db.select().from(tables.notifySettings).where(inArray(tables.notifySettings.userId, ids)) : [];
  const channels = new Set<string>(["app"]);
  const base = deps.baseUrl ?? process.env.KVAOS_APP_URL ?? "http://localhost:3000";
  const link = n.link ? (n.link.startsWith("http") ? n.link : `${base}${n.link}`) : "";
  for (const u of users) {
    const s = settings.find((x) => x.userId === u.id);
    const kindOn = (s?.kinds as Record<string, boolean> | undefined)?.[n.kind] !== false;
    if (!kindOn) continue;
    if (s?.email !== false) {
      try {
        await sendEmail(db, { to: u.email, subject: `[Davin] ${n.title}`, text: `${n.body ?? ""}\n\n${link}`.trim(), tag: n.kind });
        channels.add("email");
      } catch (e) {
        console.error("[notify] email failed:", (e as Error).message);
      }
    }
    if (s?.telegramChatId && (deps.telegram || process.env.TELEGRAM_BOT_TOKEN)) {
      try {
        await (deps.telegram ?? telegramSend)(s.telegramChatId, `${n.title}\n${n.body ?? ""}\n${link}`.trim());
        channels.add("telegram");
      } catch {
        // Telegram is best effort; the in-app notification still exists.
      }
    }
  }
  const id = newId("ntf");
  await db.insert(tables.notifications).values({ id, workspaceId: n.workspaceId, userId: n.userId, projectId: n.projectId, kind: n.kind, title: n.title.slice(0, 300), body: (n.body ?? "").slice(0, 4000), link: n.link, channels: [...channels] });
  return { id, channels: [...channels] };
};

export const listNotifications = async (workspaceId: string, userId: string, limit = 50) => {
  const rows = await (await getDb()).select().from(tables.notifications).where(eq(tables.notifications.workspaceId, workspaceId)).orderBy(desc(tables.notifications.createdAt)).limit(limit);
  return rows.filter((r) => !r.userId || r.userId === userId);
};

export const markNotificationsRead = async (workspaceId: string, ids?: string[]) => {
  const db = await getDb();
  const where = ids?.length ? and(eq(tables.notifications.workspaceId, workspaceId), inArray(tables.notifications.id, ids)) : and(eq(tables.notifications.workspaceId, workspaceId), isNull(tables.notifications.readAt));
  await db.update(tables.notifications).set({ readAt: new Date() }).where(where);
};

export const getNotifySettings = async (userId: string) => {
  const [s] = await (await getDb()).select().from(tables.notifySettings).where(eq(tables.notifySettings.userId, userId));
  return { email: s?.email ?? true, telegramChatId: s?.telegramChatId ?? null, kinds: (s?.kinds as Record<string, boolean>) ?? {}, telegramAvailable: !!process.env.TELEGRAM_BOT_TOKEN };
};

export const saveNotifySettings = async (userId: string, v: { email?: boolean; telegramChatId?: string | null; kinds?: Record<string, boolean> }) => {
  const cur = await getNotifySettings(userId);
  const next = { email: v.email ?? cur.email, telegramChatId: v.telegramChatId === undefined ? cur.telegramChatId : v.telegramChatId, kinds: { ...cur.kinds, ...(v.kinds ?? {}) } };
  await (await getDb()).insert(tables.notifySettings).values({ userId, ...next }).onConflictDoUpdate({ target: tables.notifySettings.userId, set: next });
  return next;
};
