import { z } from "zod";
import { getNotifySettings, listNotifications, markNotificationsRead, saveNotifySettings } from "@kvaos/agent";
import { getCurrentUser as currentUser } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

/** The signed-in member's notifications and notification settings. */
export async function GET() {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in" }, { status: 401 });
  const list = await listNotifications(user.workspaceId, user.id, 30);
  return Response.json({ notifications: list, unread: list.filter((n) => !n.readAt).length, settings: await getNotifySettings(user.id) });
}

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read"), ids: z.array(z.string()).max(100).optional() }),
  z.object({
    action: z.literal("settings"),
    email: z.boolean().optional(),
    telegramChatId: z.string().trim().regex(/^-?\d{3,20}$/).nullable().optional(),
    kinds: z.record(z.boolean()).optional(),
  }),
]);

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in" }, { status: 401 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  if (p.data.action === "read") {
    await markNotificationsRead(user.workspaceId, p.data.ids);
    return Response.json({ ok: true });
  }
  const { action: _a, ...v } = p.data;
  return Response.json({ settings: await saveNotifySettings(user.id, v) });
}
