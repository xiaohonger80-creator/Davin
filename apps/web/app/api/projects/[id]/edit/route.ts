import { applyOps, EditError, fillAudioDurations, type CompositionDoc } from "@kvaos/shared";
import { assetLengths } from "@/lib/server/media";
import { guardProject } from "@/lib/server/guard";
import { latestComposition, saveComposition } from "@/lib/server/projects";

/**
 * Apply edit ops to the current composition and save the result as one new version.
 * Body: { ops: EditOp[], baseVersion?: number, summary?: string }. When baseVersion is given and the head has moved
 * (someone else edited), the request is rejected with 409 so no edit is lost.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "edit");
  if (g.error) return g.error;
  const body = (await req.json().catch(() => null)) as { ops?: unknown[]; baseVersion?: number; summary?: string } | null;
  if (!body || !Array.isArray(body.ops) || body.ops.length === 0) return Response.json({ error: "ops[] is required" }, { status: 400 });
  if (body.ops.length > 500) return Response.json({ error: "Too many ops in one edit (max 500)" }, { status: 413 });
  const cur = await latestComposition(id);
  if (!cur) return Response.json({ error: "No composition" }, { status: 404 });
  if (body.baseVersion !== undefined && body.baseVersion !== cur.version)
    return Response.json({ error: "The composition changed. Reload and try again.", version: cur.version }, { status: 409 });
  try {
    const { doc, diff } = applyOps(cur.doc as CompositionDoc, body.ops, typeof body.summary === "string" ? body.summary.slice(0, 200) : undefined);
    fillAudioDurations(doc, await assetLengths(id)); // older docs: give audio clips a length so ducking and fades work
    const saved = await saveComposition(id, doc, "user", diff.summary, diff);
    return Response.json({ version: saved.version, doc: saved.doc, diff });
  } catch (e) {
    if (e instanceof EditError) return Response.json({ error: e.message }, { status: 422 });
    throw e;
  }
}
