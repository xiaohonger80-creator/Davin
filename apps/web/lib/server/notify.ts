import { getDb, eq, tables } from "@kvaos/db";
import { notify as send, type NotifyInput } from "@kvaos/agent";

/** Notifications from the web app; never throws (a failed notification must not fail the action). */
export const notify = async (n: NotifyInput) => {
  try {
    return await send(n);
  } catch (e) {
    console.warn("[notify]", (e as Error).message);
    return null;
  }
};

export const renderFinished = async (projectId: string, renderId: string, ok: boolean, error?: string) => {
  const [p] = await (await getDb()).select({ workspaceId: tables.projects.workspaceId, title: tables.projects.title }).from(tables.projects).where(eq(tables.projects.id, projectId));
  if (!p) return;
  const [r] = await (await getDb()).select({ tier: tables.renders.tier, seconds: tables.renders.seconds }).from(tables.renders).where(eq(tables.renders.id, renderId));
  await notify({
    workspaceId: p.workspaceId,
    projectId,
    kind: ok ? "render_done" : "render_failed",
    title: ok ? `🎬 “${p.title}” ${r?.tier ?? ""} is ready${r?.seconds ? ` (${Math.round(r.seconds)} s)` : ""}` : `⚠️ Render of “${p.title}” failed`,
    body: ok ? "" : (error ?? "").slice(0, 500),
    link: `/app/p/${projectId}/export`,
  });
};