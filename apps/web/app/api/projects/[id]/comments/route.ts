import { guardProject } from "@/lib/server/guard";
import { asc, db, eq, newId, tables } from "@/lib/server/db";

/** Frame-accurate timeline comments. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  const rows = await (await db()).select().from(tables.comments).where(eq(tables.comments.projectId, id)).orderBy(asc(tables.comments.atSec));
  return Response.json({ comments: rows });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "comment");
  if (g.error) return g.error;
  const body = (await req.json().catch(() => null)) as { frame?: number; fps?: number; text?: string } | null;
  const text = body?.text?.trim();
  if (!text || !Number.isInteger(body?.frame) || body!.frame! < 0 || !body?.fps) return Response.json({ error: "frame, fps and text are required" }, { status: 400 });
  const row = { id: newId("cmt"), projectId: id, userId: g.user.id, author: g.user.name || g.user.email.split("@")[0]!, frame: body.frame!, atSec: body.frame! / body.fps, text: text.slice(0, 2000) };
  await (await db()).insert(tables.comments).values(row);
  return Response.json({ comment: { ...row, resolved: false, createdAt: new Date() } });
}
