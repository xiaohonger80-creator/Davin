import { z } from "zod";
import { createStoryboard, estimateShot, listEntities, listShots } from "@kvaos/agent";
import { getPreset } from "@kvaos/adapters";
import { guardProject } from "@/lib/server/guard";
import { db, inArray, tables } from "@/lib/server/db";
import { runningTasks } from "@/lib/server/gen";

/** Shots + per-shot estimate + the assets they use + the workspace entities (for the pickers). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  const shots = await listShots(id);
  const ids = [...new Set(shots.flatMap((s) => [s.keyframeAssetId, s.clipAssetId, ...s.variants]).filter(Boolean) as string[])];
  const assets = ids.length ? await (await db()).select({ id: tables.assets.id, path: tables.assets.path, kind: tables.assets.kind, provenance: tables.assets.provenance }).from(tables.assets).where(inArray(tables.assets.id, ids)) : [];
  const estimates = await Promise.all(shots.map((s) => estimateShot(s)));
  const entities = await listEntities(g.project.workspaceId);
  return Response.json({
    shots: shots.map((s, i) => ({ ...s, estimate: estimates[i] })),
    assets: Object.fromEntries(assets.map((a) => [a.id, a])),
    entities: entities.map((e) => ({ id: e.id, type: e.type, name: e.name, personBased: e.personBased, consent: !!e.consentId, thumb: e.refs.find((r) => r.mime.startsWith("image/"))?.path ?? null })),
    running: runningTasks(id).filter((t) => t.kind.startsWith("storyboard")).length,
  });
}

const Shot = z.object({
  title: z.string().max(80).optional(),
  prompt: z.string().min(3).max(2000),
  dialogue: z.string().max(1000).optional(),
  durationSec: z.number().min(1).max(8).optional(),
  aspect: z.string().max(8).optional(),
  cameraPreset: z.string().max(60).nullish(),
  vfxPreset: z.string().max(60).nullish(),
  entityIds: z.array(z.string()).max(4).optional(),
  preference: z.enum(["fast", "balanced", "best"]).optional(),
  stillOnly: z.boolean().optional(),
});

/** Replace the storyboard (and the rough cut placeholders). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "edit");
  if (g.error) return g.error;
  const p = z.object({ shots: z.array(Shot).min(1).max(40) }).safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  for (const s of p.data.shots) for (const pr of [s.cameraPreset, s.vfxPreset]) if (pr && !getPreset(pr)) return Response.json({ error: `Unknown preset ${pr}` }, { status: 400 });
  const aspect = g.project.aspect;
  const shots = await createStoryboard(id, p.data.shots.map((s) => ({ ...s, aspect: s.aspect ?? aspect })), "user");
  return Response.json({ shots });
}