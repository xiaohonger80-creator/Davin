import { z } from "zod";
import { getDb } from "@kvaos/db";
import { audit } from "@kvaos/agent";
import { guardProject } from "@/lib/server/guard";
import { db, desc, eq, newId, tables } from "@/lib/server/db";
import { notify } from "@/lib/server/notify";

export const dynamic = "force-dynamic";

/** In-app review decisions (Reviewer and up): approve or request changes, shown as "Approved by client". */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  const rows = await (await db()).select().from(tables.reviewDecisions).where(eq(tables.reviewDecisions.projectId, id)).orderBy(desc(tables.reviewDecisions.createdAt)).limit(20);
  return Response.json({ decisions: rows, role: g.project.role });
}

const Body = z.object({ decision: z.enum(["approve", "changes"]), note: z.string().trim().max(2000).default("") });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "approve");
  if (g.error) return g.error;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  const row = { id: newId("rvd"), shareId: null, projectId: id, userId: g.user.id, decision: p.data.decision, name: g.user.name || g.user.email, note: p.data.note };
  await (await db()).insert(tables.reviewDecisions).values(row);
  await audit(await getDb(), { actorId: g.user.id, actorEmail: g.user.email, action: `review.${p.data.decision}`, targetType: "project", targetId: id, workspaceId: g.project.workspaceId, detail: { role: g.project.role } });
  await notify({ workspaceId: g.project.workspaceId, projectId: id, kind: "review", title: p.data.decision === "approve" ? `✅ ${row.name} approved “${g.project.title}”` : `✏️ ${row.name} requested changes on “${g.project.title}”`, body: p.data.note, link: `/app/p/${id}` });
  return Response.json(row);
}