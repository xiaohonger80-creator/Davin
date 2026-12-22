import { history } from "@kvaos/db";
import { guardProject } from "@/lib/server/guard";
import { db } from "@/lib/server/db";

/** History list (newest first) and undo/redo state. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  const d = await db();
  return Response.json({ ...(await history.historyState(d, id)), versions: await history.listHistory(d, id, 200) });
}
