import type { CompositionDoc } from "@kvaos/shared";
import { RENDER_TIERS } from "@kvaos/shared";
import { guardProject } from "@/lib/server/guard";
import { measureMixLoudness } from "@/lib/server/media";
import { latestComposition } from "@/lib/server/projects";

/** Measure the loudness of the current audio mix (LUFS meter in the Studio). Renders audio only. */
export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "edit");
  if (g.error) return g.error;
  const c = await latestComposition(id);
  if (!c) return Response.json({ error: "No composition" }, { status: 404 });
  const doc = c.doc as CompositionDoc;
  if (!doc.audio.some((t) => t.clips.length) && !doc.tracks.some((t) => t.layers.some((l) => l.type === "video")))
    return Response.json({ error: "There is no audio in this composition" }, { status: 422 });
  try {
    const m = await measureMixLoudness(id, doc);
    const target = doc.loudnessLufs ?? RENDER_TIERS.social.loudnessLufs;
    return Response.json({ version: c.version, ...m, targetLufs: target });
  } catch (e) {
    return Response.json({ error: (e as Error).message.slice(0, 500) }, { status: 500 });
  }
}
