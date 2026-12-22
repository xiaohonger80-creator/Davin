import { join } from "node:path";
import { evidenceDir, listSources } from "@kvaos/agent";
import { guardProject } from "@/lib/server/guard";
import { fileResponse } from "@/lib/server/files";

/** Downloads one stored source file. Always as an attachment: downloaded HTML is never rendered on our origin. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; sid: string }> }) {
  const { id, sid } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  const s = (await listSources(id)).find((x) => x.id === sid);
  if (!s) return new Response("Not found", { status: 404 });
  return fileResponse(join(evidenceDir(id), s.localPath), req.headers.get("range"), `${s.id}_${s.localPath.split("/").pop()}`);
}
