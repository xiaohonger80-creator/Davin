import { z } from "zod";
import type { CompositionDoc } from "@kvaos/shared";
import { guardProject } from "@/lib/server/guard";
import { latestComposition } from "@/lib/server/projects";
import { enqueueRender, listRenders, PlanLimitError, QueueFullError } from "@/lib/server/renders";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  return Response.json({ renders: await listRenders(id) });
}

const Body = z.object({ tier: z.enum(["draft", "social", "hd_pro", "uhd", "uhd_hfr"]), prores: z.boolean().optional() });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "spend");
  if (g.error) return g.error;
  if (!g.user.verified) return Response.json({ error: "Verify your email before rendering / សូមបញ្ជាក់អ៊ីមែលជាមុនសិន" }, { status: 403 });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "tier must be one of draft, social, hd_pro, uhd, uhd_hfr" }, { status: 400 });
  const c = await latestComposition(id);
  if (!c) return Response.json({ error: "No composition" }, { status: 404 });
  try {
    const renderId = await enqueueRender(id, c.doc as CompositionDoc, c.version, body.data.tier, { prores: body.data.prores });
    return Response.json({ id: renderId }, { status: 202 });
  } catch (e) {
    if (e instanceof QueueFullError) return Response.json({ error: e.message, code: `queue_full_${e.scope}` }, { status: e.scope === "workspace" ? 429 : 503, headers: { "Retry-After": e.scope === "workspace" ? "30" : "120" } });
    if (e instanceof PlanLimitError) return Response.json({ error: e.message, code: e.code, upgradeTo: e.upgradeTo }, { status: e.code === "suspended" ? 423 : 402 });
    throw e;
  }
}
