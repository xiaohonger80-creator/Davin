import { guardProject } from "@/lib/server/guard";
import { fileResponse } from "@/lib/server/files";
import { insideDir, projectAssetsDir } from "@/lib/server/paths";

/** Serves a project's assets (the "asset:" scheme in the browser Player). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; path: string[] }> }) {
  const { id, path } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  const file = insideDir(projectAssetsDir(id), path.map((p) => decodeURIComponent(p)).join("/"));
  if (!file) return new Response("Forbidden", { status: 403 });
  return fileResponse(file, req.headers.get("range"));
}
