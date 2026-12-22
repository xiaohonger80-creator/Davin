import { z } from "zod";
import { audit, forgetLesson, listLessons, setShareLessons } from "@kvaos/agent";
import { db } from "@/lib/server/db";
import { guardWorkspace } from "@/lib/server/guard";

/** What Davin learned in this workspace: list, forget one, and the opt-in to share structures with other workspaces. */
export async function GET() {
  const g = await guardWorkspace("view");
  if (g.error) return g.error;
  const rows = await listLessons(g.user.workspaceId!);
  return Response.json({ lessons: rows.map((r) => ({ id: r.id, projectId: r.projectId, source: r.source, client: r.client, aspect: r.aspect, durationSec: r.durationSec, topic: r.topic, score: r.score, signals: r.signals, shared: r.shared, uses: r.uses, updatedAt: r.updatedAt })) });
}

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("share"), enabled: z.enum(["on", "off"]) }),
  z.object({ action: z.literal("forget"), id: z.string().min(3).max(60) }),
]);

export async function POST(req: Request) {
  const raw = await req.json().catch(() => null);
  const b = Body.safeParse(raw);
  if (!b.success) return Response.json({ error: b.error.issues[0]?.message ?? "Bad request" }, { status: 400 });
  // Sharing is a workspace decision (owner/admin); forgetting a lesson needs edit rights.
  const g = await guardWorkspace(b.data.action === "share" ? "settings" : "edit");
  if (g.error) return g.error;
  const ws = g.user.workspaceId!;
  if (b.data.action === "share") {
    const on = b.data.enabled === "on";
    await setShareLessons(ws, on);
    await audit(await db(), { workspaceId: ws, actorId: g.user.id, actorEmail: g.user.email, action: "lessons.share", detail: { on } });
    return Response.json({ ok: true, shared: on });
  }
  const ok = await forgetLesson(ws, b.data.id);
  return Response.json({ ok }, { status: ok ? 200 : 404 });
}
