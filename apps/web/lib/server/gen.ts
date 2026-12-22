import "server-only";
import { randomUUID } from "node:crypto";
import { can, type Action } from "@kvaos/shared";
import { getCurrentUser, type CurrentUser } from "./auth";
import { and, db, eq, tables } from "./db";

/** For API routes that work on the user's workspace (Library, Usage); `action` is checked against the workspace role. */
export const guardUser = async (action?: Action): Promise<{ user: CurrentUser; error?: never } | { error: Response; user?: never }> => {
  const user = await getCurrentUser();
  if (!user) return { error: Response.json({ error: "Not signed in" }, { status: 401 }) };
  if (action && (!user.workspaceId || !can(user.role, action))) return { error: Response.json({ error: "Your role can't do this. / តួនាទីរបស់អ្នកមិនអាចធ្វើបែបនេះបានទេ។", code: "role" }, { status: 403 }) };
  if (action && action !== "view" && user.workspaceSuspended) return { error: Response.json({ error: "This workspace is suspended.", code: "suspended" }, { status: 423 }) };
  return { user };
};

export const isOwner = async (user: CurrentUser) => {
  const [m] = await (await db())
    .select()
    .from(tables.workspaceMembers)
    .where(and(eq(tables.workspaceMembers.workspaceId, user.workspaceId), eq(tables.workspaceMembers.userId, user.id)));
  return m?.role === "owner";
};

/**
 * Long generation runs (a clip takes 10 s – several minutes on free GPUs) continue after the request returns.
 * The client polls the task (and the project's jobs for live progress). Kept on globalThis for Next.js hot reload.
 */
type Task = { id: string; projectId: string; kind: string; state: "running" | "done" | "failed"; startedAt: number; result?: unknown; error?: string };
const g = globalThis as unknown as { __kvaosTasks?: Map<string, Task> };
const tasks = (g.__kvaosTasks ??= new Map());

export const startTask = (projectId: string, kind: string, fn: () => Promise<unknown>): Task => {
  const t: Task = { id: `tsk_${randomUUID().slice(0, 12)}`, projectId, kind, state: "running", startedAt: Date.now() };
  tasks.set(t.id, t);
  void fn()
    .then((result) => Object.assign(t, { state: "done", result }))
    .catch((e) => Object.assign(t, { state: "failed", error: (e as Error).message }));
  // Forget finished tasks after an hour.
  for (const [id, x] of tasks) if (x.state !== "running" && Date.now() - x.startedAt > 3600_000) tasks.delete(id);
  return t;
};

export const getTask = (id: string, projectId: string) => {
  const t = tasks.get(id);
  return t && t.projectId === projectId ? t : null;
};

export const runningTasks = (projectId: string) => [...tasks.values()].filter((t) => t.projectId === projectId && t.state === "running");
