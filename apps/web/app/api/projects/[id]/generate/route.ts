import { z } from "zod";
import { activeModels, checkEntityConsent, entityContext, generate, getEntity, modelHealth, placeAsset, spendDecision } from "@kvaos/agent";
import { route } from "@kvaos/adapters";
import { featureOff, guardProject } from "@/lib/server/guard";
import { getTask, startTask } from "@/lib/server/gen";

const Body = z.object({
  request: z.object({
    kind: z.enum(["image", "video", "upscale"]),
    mode: z.string().min(2).max(10),
    prompt: z.string().max(2000).default(""),
    aspect: z.string().max(8).optional(),
    durationSec: z.number().positive().max(10).optional(),
    image: z.string().max(400).optional(),
    endImage: z.string().max(400).optional(),
    seed: z.number().int().optional(),
  }),
  preference: z.enum(["fast", "balanced", "best"]).optional(),
  model: z.string().max(60).optional(),
  cameraPreset: z.string().max(60).optional(),
  vfxPreset: z.string().max(60).optional(),
  entityIds: z.array(z.string()).max(4).optional(),
  /** The estimate the user saw and approved by clicking Generate. Missing → estimate only. */
  approvedCredits: z.number().int().min(0).optional(),
  place: z.object({ atSec: z.number().min(0) }).optional(),
  regenerateOf: z.string().optional(),
});

/** Estimate (no approvedCredits) or start a generation the user approved. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "spend");
  if (g.error) return g.error;
  const off = await featureOff("generation");
  if (off) return off;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  const b = parsed.data;
  const ws = g.project.workspaceId;
  if (b.request.kind !== "upscale" && b.request.prompt.trim().length < 3) return Response.json({ error: "Write a prompt (3+ characters)" }, { status: 400 });

  // Entities → reference images + text; real people need consent.
  let prompt = b.request.prompt;
  let refImages: string[] | undefined;
  if (b.entityIds?.length) {
    const ents = [];
    for (const eid of b.entityIds) {
      const e = await getEntity(eid, ws);
      if (!e) return Response.json({ error: `Unknown entity ${eid}` }, { status: 400 });
      if (e.personBased) {
        const c = await checkEntityConsent(eid, ws);
        if (!c.ok) return Response.json({ error: c.reason, code: "no_consent" }, { status: 403 });
      }
      ents.push(e);
    }
    const ec = entityContext(ents);
    if (ec.text) prompt = `${prompt}. ${ec.text}`;
    refImages = ec.refImages.length ? ec.refImages : undefined;
  }
  const mode = refImages && b.request.kind === "image" && b.request.mode === "t2i" ? "ref-id" : b.request.mode;
  const { candidates, rejected } = route(
    await activeModels(),
    { kind: b.request.kind, mode, durationSec: b.request.durationSec, aspect: b.request.aspect, preference: b.preference, pinned: b.model, needs: { characterRef: !!refImages } },
    await modelHealth(),
  );
  const top = candidates[0];
  if (!top) return Response.json({ error: `No available model: ${rejected.map((r) => `${r.id} (${r.reason})`).join(", ")}`, rejected }, { status: 422 });
  const estimate = {
    model: top.model.id,
    name: top.model.name,
    credits: top.credits,
    etaSec: top.etaSec,
    free: top.model.free,
    fallbacks: candidates.slice(1, 4).map((c) => ({ model: c.model.id, name: c.model.name, credits: c.credits, status: c.status })),
    skipped: rejected,
    // A fallback can cost more than the first choice: the approval must cover the most expensive model in the chain.
    maxCredits: Math.max(...candidates.slice(0, 3).map((c) => c.credits)),
  };
  const guard = await spendDecision({ workspaceId: ws, projectId: id, estimate: estimate.maxCredits, approval: { kind: "user", credits: estimate.maxCredits } });
  if (b.approvedCredits === undefined) return Response.json({ estimate, guard });
  if (b.approvedCredits < estimate.credits) return Response.json({ error: "The price changed. Check the new estimate and approve again.", estimate }, { status: 409 });

  const task = startTask(id, `generate:${b.request.kind}`, async () => {
    const r = await generate({
      workspaceId: ws,
      projectId: id,
      agent: "user",
      request: { ...b.request, prompt, mode, refImages },
      preference: b.preference,
      pinnedModel: b.model,
      cameraPreset: b.cameraPreset,
      vfxPreset: b.vfxPreset,
      approval: { kind: "user", credits: b.approvedCredits! },
      provenance: { entities: b.entityIds, regenerateOf: b.regenerateOf, by: g.user.id },
    });
    if (r.ok && b.place && r.asset.kind !== "text") {
      const dur = r.asset.kind === "image" ? 4 : (r.asset.durationSec ?? b.request.durationSec ?? 3);
      const placed = await placeAsset(id, { src: `asset:${r.asset.path}`, kind: r.asset.kind, durationSec: Math.round(dur * 1000) / 1000, atSec: b.place.atSec, name: (b.request.prompt || "Generated").slice(0, 40) }, "user");
      return { ...r, placed };
    }
    return r;
  });
  return Response.json({ taskId: task.id, estimate });
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  const t = getTask(new URL(req.url).searchParams.get("task") ?? "", id);
  if (!t) return Response.json({ error: "Unknown task" }, { status: 404 });
  return Response.json({ task: t });
}