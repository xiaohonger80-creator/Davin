import { z } from "zod";
import { createEntity, listEntities, ENTITY_TYPES, CONSENT_STATEMENT_EN, CONSENT_STATEMENT_KM } from "@kvaos/agent";
import { guardUser } from "@/lib/server/gen";

/** Workspace Library: characters, products, locations, voices, styles. */
export async function GET(req: Request) {
  const g = await guardUser();
  if (g.error) return g.error;
  const type = new URL(req.url).searchParams.get("type");
  const list = await listEntities(g.user.workspaceId, (ENTITY_TYPES as readonly string[]).includes(type ?? "") ? (type as (typeof ENTITY_TYPES)[number]) : undefined);
  return Response.json({ entities: list, consentStatement: { km: CONSENT_STATEMENT_KM, en: CONSENT_STATEMENT_EN } });
}

const Body = z.object({
  type: z.enum(ENTITY_TYPES),
  name: z.string().trim().min(1).max(80),
  description: z.string().max(2000).default(""),
  personBased: z.boolean().optional(),
  meta: z.object({ outfit: z.string().max(300).optional(), styleLock: z.string().max(500).optional(), palette: z.array(z.string().max(20)).max(8).optional(), lut: z.string().max(80).optional(), motion: z.string().max(200).optional(), voiceDescription: z.string().max(300).optional() }).optional(),
});

export async function POST(req: Request) {
  const g = await guardUser("edit");
  if (g.error) return g.error;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  return Response.json({ entity: await createEntity({ workspaceId: g.user.workspaceId, ...p.data }) });
}