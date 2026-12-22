import { guardProject } from "@/lib/server/guard";
import { and, db, eq, tables } from "@/lib/server/db";

const where = (id: string, cid: string) => and(eq(tables.comments.projectId, id), eq(tables.comments.id, cid));

/** Resolve / reopen a comment. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; cid: string }> }) {
  const { id, cid } = await params;
  const g = await guardProject(id, "comment");
  if (g.error) return g.error;
  const body = (await req.json().catch(() => ({}))) as { resolved?: boolean };
  await (await db()).update(tables.comments).set({ resolved: Boolean(body.resolved) }).where(where(id, cid));
  return Response.json({ ok: true });
}

export async function DELETE(_: Request, { params }: { params: Promise<{ id: string; cid: string }> }) {
  const { id, cid } = await params;
  const g = await guardProject(id, "comment");
  if (g.error) return g.error;
  await (await db()).delete(tables.comments).where(where(id, cid));
  return Response.json({ ok: true });
}
