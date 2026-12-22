import { z } from "zod";
import { getShot, pickVariant, updateShot } from "@kvaos/agent";
import { getPreset } from "@kvaos/adapters";
import { guardProject } from "@/lib/server/guard";

const Patch = z.object({
  title: z.string().max(80).optional(),
  prompt: z.string().min(3).max(2000).optional(),
  dialogue: z.string().max(1000).optional(),
  durationSec: z.number().min(1).max(8).optional(),
  cameraPreset: z.string().max(60).nullable().optional(),
  vfxPreset: z.string().max(60).nullable().optional(),
  entityIds: z.array(z.string()).max(4).optional(),
  preference: z.enum(["fast", "balanced", "best"]).optional(),
  imageModel: z.string().max(60).nullable().optional(),
  videoModel: z.string().max(60).nullable().optional(),
  approved: z.boolean().optional(),
  stillOnly: z.boolean().optional(),
  pickVariant: z.string().optional(),
});

/** Edit a shot (prompt, preset, model…), approve it, or pick a variant as its key frame. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; shotId: string }> }) {
  const { id, shotId } = await params;
  const g = await guardProject(id, "edit");
  if (g.error) return g.error;
  const s = await getShot(shotId);
  if (!s || s.projectId !== id) return Response.json({ error: "Not found" }, { status: 404 });
  const p = Patch.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  for (const pr of [p.data.cameraPreset, p.data.vfxPreset]) if (pr && !getPreset(pr)) return Response.json({ error: `Unknown preset ${pr}` }, { status: 400 });
  if (p.data.pickVariant) return Response.json({ shot: await pickVariant(shotId, p.data.pickVariant) });
  const { pickVariant: _p, ...patch } = p.data;
  return Response.json({ shot: await updateShot(shotId, patch) });
}