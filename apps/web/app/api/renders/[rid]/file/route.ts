import { join } from "node:path";
import { downloadUrl, s3Config } from "@kvaos/agent";
import { guardProject } from "@/lib/server/guard";
import { fileResponse } from "@/lib/server/files";
import { projectRendersDir } from "@/lib/server/paths";
import { getRender } from "@/lib/server/renders";

export async function GET(req: Request, { params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  const r = await getRender(rid);
  if (!r || r.status !== "done" || !r.outputPath) return new Response("Not found", { status: 404 });
  const g = await guardProject(r.projectId);
  if (g.error) return g.error;
  const meta = (r.meta ?? {}) as { takenDown?: boolean; s3Key?: string };
  if (meta.takenDown) return new Response("This video was taken down after a moderation review.", { status: 451 });
  const download = new URL(req.url).searchParams.has("download") ? `${g.project.title.replace(/[^\p{L}\p{M}\p{N}_-]+/gu, "_")}_${r.tier}.${r.outputPath.split(".").pop()}` : undefined;
  // Production: downloads come straight from object storage with a 15-minute signed link.
  const cfg = s3Config();
  if (download && cfg && meta.s3Key) return Response.redirect(downloadUrl(cfg, meta.s3Key, download), 302);
  return fileResponse(join(projectRendersDir(r.projectId), r.outputPath), req.headers.get("range"), download);
}
