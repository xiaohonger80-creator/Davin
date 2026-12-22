import { jobsForProject } from "@kvaos/agent";
import { guardProject } from "@/lib/server/guard";
import { runningTasks } from "@/lib/server/gen";

/** Generation jobs of the project (newest first) with live progress. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  const jobs = await jobsForProject(id, 60);
  return Response.json({
    jobs: jobs.map((j) => ({ id: j.id, model: j.modelId, status: j.status, progress: j.progress, error: j.error, errorKind: j.errorKind, estimate: j.estimateCredits, cost: j.costCredits, assetId: j.assetId, shotId: j.shotId, agent: j.agent, prompt: String((j.request as { userPrompt?: string })?.userPrompt ?? "").slice(0, 120), createdAt: j.createdAt, finishedAt: j.finishedAt })),
    tasks: runningTasks(id).map((t) => ({ id: t.id, kind: t.kind, startedAt: t.startedAt })),
  });
}