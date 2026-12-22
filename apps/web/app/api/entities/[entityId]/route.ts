import { z } from "zod";
import { addEntityRef, deleteEntity, getEntity, removeEntityRef, updateEntity, REF_VIEWS } from "@kvaos/agent";
import { guardUser } from "@/lib/server/gen";

type P = { params: Promise<{ entityId: string }> };
const MAX = 10 * 1024 * 1024;

export async function GET(_: Request, { params }: P) {
  const g = await guardUser();
  if (g.error) return g.error;
  const e = await getEntity((await params).entityId, g.user.workspaceId);
  return e ? Response.json({ entity: e }) : Response.json({ error: "Not found" }, { status: 404 });
}

const Patch = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().max(2000).optional(),
  personBased: z.boolean().optional(),
  meta: z.object({ outfit: z.string().max(300).optional(), styleLock: z.string().max(500).optional(), palette: z.array(z.string().max(20)).max(8).optional(), lut: z.string().max(80).optional(), motion: z.string().max(200).optional(), voiceDescription: z.string().max(300).optional() }).optional(),
  removeRef: z.string().optional(),
});

export async function PATCH(req: Request, { params }: P) {
  const g = await guardUser("edit");
  if (g.error) return g.error;
  const id = (await params).entityId;
  const p = Patch.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Bad request" }, { status: 400 });
  try {
    if (p.data.removeRef) return Response.json({ entity: await removeEntityRef(id, g.user.workspaceId, p.data.removeRef) });
    const { removeRef: _r, ...patch } = p.data;
    return Response.json({ entity: await updateEntity(id, g.user.workspaceId, patch) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}

/** Add a reference file (multipart: file, view). */
export async function POST(req: Request, { params }: P) {
  const g = await guardUser("edit");
  if (g.error) return g.error;
  const id = (await params).entityId;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const view = String(form?.get("view") ?? "other");
  if (!(file instanceof File)) return Response.json({ error: "Choose a file" }, { status: 400 });
  if (file.size > MAX) return Response.json({ error: "File is over 10 MB" }, { status: 413 });
  if (!(REF_VIEWS as readonly string[]).includes(view)) return Response.json({ error: "Unknown view" }, { status: 400 });
  try {
    const entity = await addEntityRef({ entityId: id, workspaceId: g.user.workspaceId, buf: Buffer.from(await file.arrayBuffer()), view: view as (typeof REF_VIEWS)[number] });
    return Response.json({ entity });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}

export async function DELETE(_: Request, { params }: P) {
  const g = await guardUser("edit");
  if (g.error) return g.error;
  await deleteEntity((await params).entityId, g.user.workspaceId);
  return Response.json({ ok: true });
}