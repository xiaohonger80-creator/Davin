import { z } from "zod";
import { addReviewComment, addReviewDecision, openShare, reviewState } from "@kvaos/agent";
import { notify } from "@/lib/server/notify";

export const dynamic = "force-dynamic";

/** Review link: state (comments on exact frames, decisions) and new comments / approve / request changes. No session needed. */
export async function GET(_: Request, { params }: { params: Promise<{ sid: string }> }) {
  const { sid } = await params;
  const o = await openShare(sid, "review");
  if (!o) return Response.json({ error: "This review link is not active." }, { status: 404 });
  const probe = o.render.probe as { video?: { fps?: number; width?: number; height?: number }; durationSec?: number } | null;
  return Response.json({ title: o.project.title, tier: o.render.tier, fps: probe?.video?.fps ?? 30, durationSec: probe?.durationSec ?? 0, ...(await reviewState(sid)) });
}

/** Simple per-link flood guard: at most 30 posts per minute. */
const hits = new Map<string, number[]>();
const limited = (sid: string) => {
  const now = Date.now();
  const list = (hits.get(sid) ?? []).filter((t) => now - t < 60_000);
  list.push(now);
  hits.set(sid, list);
  return list.length > 30;
};

const Body = z.discriminatedUnion("type", [
  z.object({ type: z.literal("comment"), name: z.string().trim().max(60).default(""), atSec: z.number().min(0), text: z.string().trim().min(1).max(2000) }),
  z.object({ type: z.literal("decision"), name: z.string().trim().max(60).default(""), decision: z.enum(["approve", "changes"]), note: z.string().max(2000).optional() }),
]);

export async function POST(req: Request, { params }: { params: Promise<{ sid: string }> }) {
  const { sid } = await params;
  if (limited(sid)) return Response.json({ error: "Too many messages; wait a minute." }, { status: 429 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  try {
    const b = p.data;
    const name = b.name || "Reviewer";
    if (b.type === "comment") {
      const c = await addReviewComment(sid, { name, atSec: b.atSec, text: b.text });
      await notify({ workspaceId: c.workspaceId, projectId: c.projectId, kind: "comment", title: `💬 ${name} @ ${c.atSec.toFixed(2)} s (frame ${c.frame})`, body: b.text, link: `/app/p/${c.projectId}` });
      return Response.json(c);
    }
    const d = await addReviewDecision(sid, { decision: b.decision, name, note: b.note });
    // A client's approval (or request for changes) tells Davin how well this video's approach worked.
    void import("@kvaos/agent").then((a) => a.bumpLesson(d.projectId, { decision: b.decision })).catch(() => {});
    await notify({ workspaceId: d.workspaceId, projectId: d.projectId, kind: "review", title: b.decision === "approve" ? `✅ ${name} approved “${d.title}”` : `✏️ ${name} requested changes on “${d.title}”`, body: b.note ?? "", link: `/app/p/${d.projectId}/export` });
    return Response.json(d);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
