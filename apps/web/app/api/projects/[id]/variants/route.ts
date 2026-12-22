import { z } from "zod";
import { compareVariants, createVariant, deleteVariant, renameVariant, switchVariant } from "@kvaos/agent";
import { guardProject } from "@/lib/server/guard";

/** Variants of a project: list with what differs, create from the active one, switch, rename, delete. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  return Response.json({ variants: await compareVariants(id) });
}

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: z.string().trim().min(1).max(40).optional(), note: z.string().max(200).optional() }),
  z.object({ action: z.literal("switch"), variantId: z.string().min(1) }),
  z.object({ action: z.literal("rename"), variantId: z.string().min(1), name: z.string().trim().min(1).max(40).optional(), note: z.string().max(200).optional() }),
  z.object({ action: z.literal("delete"), variantId: z.string().min(1) }),
]);

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "edit");
  if (g.error) return g.error;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  try {
    const b = p.data;
    if (b.action === "create") return Response.json(await createVariant(id, { name: b.name, note: b.note, createdBy: g.user.id }));
    if (b.action === "switch") return Response.json(await switchVariant(id, b.variantId));
    if (b.action === "rename") return Response.json(await renameVariant(id, b.variantId, { name: b.name, note: b.note }).then(() => ({ ok: true })));
    await deleteVariant(id, b.variantId);
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}