import { fillAudioDurations, validateComposition } from "@kvaos/shared";
import { assetLengths } from "@/lib/server/media";
import { guardProject } from "@/lib/server/guard";
import { latestComposition, saveComposition } from "@/lib/server/projects";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  const c = await latestComposition(id);
  if (!c) return Response.json({ error: "No composition" }, { status: 404 });
  return Response.json({ version: c.version, doc: c.doc });
}

/** Saves a new version. The body must be a valid CompositionDoc. */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "edit");
  if (g.error) return g.error;
  const text = await req.text();
  if (text.length > 2_000_000) return Response.json({ error: "Composition too large" }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ errors: ["(root): not valid JSON"] }, { status: 400 });
  }
  const v = validateComposition({ ...(body as object), id });
  if (!v.ok) return Response.json({ errors: v.errors }, { status: 422 });
  fillAudioDurations(v.doc, await assetLengths(id));
  const saved = await saveComposition(id, v.doc, "user", "Edited Composition JSON");
  return Response.json(saved);
}
