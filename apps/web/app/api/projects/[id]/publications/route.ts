import { z } from "zod";
import { approvePublication, cancelPublication, listPublications, PLATFORMS, preparePublication, publishAccounts } from "@kvaos/agent";
import { guardProject } from "@/lib/server/guard";

export const dynamic = "force-dynamic";

/** Posts of a project, and which platforms have keys in .env (presence only). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  return Response.json({ accounts: publishAccounts(), publications: await listPublications(id) });
}

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("prepare"),
    platform: z.enum(PLATFORMS),
    renderId: z.string().min(1),
    title: z.string().trim().min(1).max(150),
    description: z.string().max(4000).default(""),
    tags: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
    privacy: z.enum(["private", "unlisted", "public"]).default("private"),
    scheduledAt: z.string().datetime({ offset: true }).optional(),
    includeSources: z.boolean().default(true),
  }),
  // Approval is a person's click in a signed-in session, one post at a time. Davin and MCP keys cannot reach this.
  z.object({ action: z.literal("approve"), publicationId: z.string().min(1), confirm: z.literal(true) }),
  z.object({ action: z.literal("cancel"), publicationId: z.string().min(1) }),
]);

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "spend");
  if (g.error) return g.error;
  if (!g.user.verified) return Response.json({ error: "Verify your email first / សូមបញ្ជាក់អ៊ីមែលជាមុនសិន" }, { status: 403 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  try {
    const b = p.data;
    if (b.action === "prepare") {
      const { action: _a, platform, renderId, ...r } = b;
      return Response.json(await preparePublication(id, platform, renderId, r, g.user.id));
    }
    if (b.action === "approve") return Response.json(await approvePublication(id, b.publicationId, g.user.id));
    await cancelPublication(id, b.publicationId);
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
