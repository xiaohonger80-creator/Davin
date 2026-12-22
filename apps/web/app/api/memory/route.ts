import { forgetMemory, recall } from "@kvaos/agent";
import { guardUser } from "@/lib/server/gen";

/** Library → Memory: what Davin remembers for this workspace (and its projects). Secrets are never stored. */
export async function GET(req: Request) {
  const g = await guardUser();
  if (g.error) return g.error;
  const q = new URL(req.url).searchParams.get("q")?.slice(0, 200) || undefined;
  const rows = await recall({ workspaceId: g.user.workspaceId, query: q, scopes: ["workspace", "project", "skill"], limit: 200, touch: false });
  return Response.json({ memories: rows.map((m) => ({ id: m.id, scope: m.scope, projectId: m.projectId, kind: m.kind, key: m.key, value: m.value.slice(0, 500), uses: m.uses, updatedAt: m.updatedAt })) });
}

export async function DELETE(req: Request) {
  const g = await guardUser("edit");
  if (g.error) return g.error;
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return Response.json({ error: "id required" }, { status: 400 });
  await forgetMemory(g.user.workspaceId, id);
  return Response.json({ ok: true });
}