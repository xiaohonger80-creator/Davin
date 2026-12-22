import { history } from "@kvaos/db";
import { guardProject } from "@/lib/server/guard";
import { db } from "@/lib/server/db";

/**
 * POST /history/undo | /history/redo | /history/restore {version} | /history/snapshot {version, name}
 * Returns the new head ({ version, doc }) plus undo/redo state.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string; action: string }> }) {
  const { id, action } = await params;
  const g = await guardProject(id, "edit");
  if (g.error) return g.error;
  const d = await db();
  const body = (await req.json().catch(() => ({}))) as { version?: number; name?: string | null };
  let head: { version: number; doc: unknown; summary?: string } | null = null;
  switch (action) {
    case "undo":
      head = await history.undo(d, id);
      if (!head) return Response.json({ error: "Nothing to undo" }, { status: 409 });
      break;
    case "redo":
      head = await history.redo(d, id);
      if (!head) return Response.json({ error: "Nothing to redo" }, { status: 409 });
      break;
    case "restore":
      if (!Number.isInteger(body.version)) return Response.json({ error: "version is required" }, { status: 400 });
      head = await history.restoreVersion(d, id, body.version!);
      if (!head) return Response.json({ error: "No such version" }, { status: 404 });
      break;
    case "snapshot": {
      if (!Number.isInteger(body.version)) return Response.json({ error: "version is required" }, { status: 400 });
      const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : null;
      await history.nameSnapshot(d, id, body.version!, name || null);
      return Response.json({ ok: true });
    }
    default:
      return Response.json({ error: "Unknown action" }, { status: 404 });
  }
  return Response.json({ version: head.version, doc: head.doc, summary: head.summary ?? "", ...(await history.historyState(d, id)) });
}
