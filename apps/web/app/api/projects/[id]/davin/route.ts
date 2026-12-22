import { z } from "zod";
import { asc, db, eq, tables } from "@/lib/server/db";
import { featureOff, guardProject } from "@/lib/server/guard";
import { askDavin, davinReady, davinStatus, resumeIfInterrupted } from "@/lib/server/davin";
import { getDb } from "@kvaos/db";
import { moderatePrompt, rateLimit } from "@kvaos/agent";
import { checkAutonomy } from "@kvaos/shared";

export const dynamic = "force-dynamic";

/** Chat messages + Davin's state. The panel polls this while Davin works. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  await resumeIfInterrupted(id);
  const messages = await (await db()).select().from(tables.chatMessages).where(eq(tables.chatMessages.projectId, id)).orderBy(asc(tables.chatMessages.createdAt));
  const plans = await (await db()).select({ id: tables.plans.id, status: tables.plans.status }).from(tables.plans).where(eq(tables.plans.projectId, id));
  return Response.json({ ...(await davinStatus(id)), autonomy: g.project.autonomy, messages, plans });
}

const Body = z.object({ text: z.string().trim().min(1).max(4000) });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "spend");
  if (g.error) return g.error;
  const off = await featureOff("davin");
  if (off) return off;
  if (!g.user.verified) return Response.json({ error: "Verify your email first / សូមបញ្ជាក់អ៊ីមែលជាមុនសិន" }, { status: 403 });
  if (!davinReady()) return Response.json({ error: "Davin needs ANTHROPIC_API_KEY in .env / Davin ត្រូវការ ANTHROPIC_API_KEY" }, { status: 503 });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Message is empty or too long" }, { status: 400 });
  if (!(await rateLimit("spend", g.user.id)).ok) return Response.json({ error: "Too many requests; wait a moment." }, { status: 429 });
  try {
    await moderatePrompt(await getDb(), body.data.text, { workspaceId: g.project.workspaceId, projectId: id, refType: "chat" });
  } catch (e) {
    return Response.json({ error: (e as Error).message, code: "moderation_blocked" }, { status: 422 });
  }
  try {
    await askDavin(id, body.data.text);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 409 });
  }
  return Response.json({ ok: true }, { status: 202 });
}

const Settings = z.object({ autonomy: z.enum(["L1", "L2", "L3"]) });

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "edit");
  if (g.error) return g.error;
  const body = Settings.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "autonomy must be L1, L2 or L3" }, { status: 400 });
  const c = checkAutonomy(g.user.plan, body.data.autonomy);
  if (!c.ok) return Response.json({ error: `${c.message.en} / ${c.message.km}`, code: c.code, upgradeTo: c.upgradeTo }, { status: 402 });
  await (await db()).update(tables.projects).set({ autonomy: body.data.autonomy }).where(eq(tables.projects.id, id));
  return Response.json({ ok: true });
}
