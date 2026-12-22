import { z } from "zod";
import { estimateShot, generateShot, generateStoryboard, getShot, listShots, spendDecision } from "@kvaos/agent";
import { guardProject } from "@/lib/server/guard";
import { startTask } from "@/lib/server/gen";

const Body = z.object({
  shotIds: z.array(z.string()).max(40).optional(),
  part: z.enum(["full", "keyframe", "video"]).optional(),
  variants: z.number().int().min(1).max(4).optional(),
  /** What the user approved. Missing → estimate only. */
  approvedCredits: z.number().int().min(0).optional(),
});

/** Generate shots (all pending ones, some, or variants of one). Estimate first; run only with the user's approval. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "spend");
  if (g.error) return g.error;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Bad request" }, { status: 400 });
  const b = p.data;
  const all = await listShots(id);
  const shots = b.shotIds ? all.filter((s) => b.shotIds!.includes(s.id)) : all.filter((s) => !s.clipAssetId || s.status === "failed");
  if (!shots.length) return Response.json({ error: "No shots to generate" }, { status: 400 });
  const per = await Promise.all(shots.map((s) => estimateShot(s, { variants: b.variants, part: b.part })));
  const total = per.reduce((a, x) => a + x.credits, 0);
  const guard = await spendDecision({ workspaceId: g.project.workspaceId, projectId: id, estimate: total, approval: { kind: "user", credits: total } });
  if (b.approvedCredits === undefined) return Response.json({ estimate: { total, shots: shots.map((s, i) => ({ id: s.id, ...per[i] })) }, guard });
  if (b.approvedCredits < total) return Response.json({ error: "The estimate changed. Approve the new total.", estimate: { total } }, { status: 409 });
  if (!guard.allow) return Response.json({ error: guard.reason, code: guard.code }, { status: 402 });
  // One shared pool: the whole batch never spends more than the user approved.
  const approval = { kind: "user" as const, credits: b.approvedCredits, pool: { remaining: b.approvedCredits } };
  const ws = g.project.workspaceId;
  const task = startTask(id, "storyboard", async () => {
    if (b.variants && b.variants > 1 && shots.length === 1) return generateShot(shots[0]!.id, { workspaceId: ws, approval, agent: "user", variants: b.variants, part: "keyframe" });
    if (b.part === "video" && shots.length === 1) return generateShot(shots[0]!.id, { workspaceId: ws, approval, agent: "user", part: "video" });
    return generateStoryboard(id, { workspaceId: ws, approval, agent: "user", part: b.part, onlyIds: shots.map((s) => s.id) });
  });
  void getShot;
  return Response.json({ taskId: task.id, total });
}