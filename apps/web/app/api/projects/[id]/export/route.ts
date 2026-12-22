import { z } from "zod";
import { buildDelivery, createShare, formatBytes, formatDuration, listDeliveries, listShares, renderPlan, setShareEnabled, signPath, type DeliveryFile } from "@kvaos/agent";
import { RENDER_TIERS, type CompositionDoc, type RenderTierId } from "@kvaos/shared";
import { featureOff, guardProject } from "@/lib/server/guard";
import { latestComposition } from "@/lib/server/projects";
import { listRenders } from "@/lib/server/renders";

export const dynamic = "force-dynamic";

const TIERS: RenderTierId[] = ["draft", "social", "hd_pro", "uhd", "uhd_hfr"];

/** Export page data: a render plan per tier (time / size from past renders), finished renders, delivery packages with signed links, share links. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  const c = await latestComposition(id);
  const doc = c?.doc as CompositionDoc | undefined;
  const plans = doc
    ? await Promise.all(
        [...TIERS.map((t) => [t, false] as const), ["uhd_hfr", true] as const].map(async ([t, prores]) => {
          const p = await renderPlan(doc, t, { prores });
          return { ...p, prores, time: `${formatDuration(p.rangeSeconds[0])}–${formatDuration(p.rangeSeconds[1])}`, size: formatBytes(p.storageBytes), label: RENDER_TIERS[t].label };
        }),
      )
    : [];
  const deliveries = (await listDeliveries(id)).map((d) => ({
    id: d.id,
    renderId: d.renderId,
    createdAt: d.createdAt,
    files: (d.files as DeliveryFile[]).map((f) => {
      const path = `/api/d/${d.id}/${encodeURIComponent(f.name)}`;
      return { ...f, url: `${path}?${signPath(path)}` };
    }),
  }));
  return Response.json({ version: c?.version ?? null, plans, renders: await listRenders(id), deliveries, shares: await listShares(id) });
}

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("deliver"), renderId: z.string().min(1), coverAtSec: z.number().min(0).optional() }),
  z.object({ action: z.literal("share"), kind: z.enum(["watch", "review"]), renderId: z.string().min(1).optional(), ttlDays: z.number().int().min(1).max(365).optional() }),
  z.object({ action: z.literal("toggleShare"), shareId: z.string().min(1), enabled: z.boolean() }),
]);

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "spend");
  if (g.error) return g.error;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  try {
    const b = p.data;
    if (b.action === "deliver") return Response.json(await buildDelivery(id, b.renderId, { coverAtSec: b.coverAtSec }));
    if (b.action === "share") return (await featureOff("public_shares")) ?? Response.json(await createShare(id, b.kind, { renderId: b.renderId, by: g.user.id, ttlDays: b.ttlDays }));
    await setShareEnabled(id, b.shareId, b.enabled);
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
