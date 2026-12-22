import { z } from "zod";
import { eq, getDb, tables } from "@kvaos/db";
import { adminGrant, audit, FLAGS, hideLesson, isFlagKey, reconcileJobs, resetFlag, resolveItem, setFlag, setModelOverride, setPlan } from "@kvaos/agent";
import { loadRegistry } from "@kvaos/adapters";
import { PLAN_ORDER } from "@kvaos/shared";
import { clientIp, guardAdmin } from "@/lib/server/guard";
import { cancelRender, retryRender } from "@/lib/server/renders";

export const dynamic = "force-dynamic";

/**
 * Admin console actions. Every call needs a platform admin with a 2FA check in the last 12 hours (guardAdmin),
 * and every change is written to the append-only audit log with the admin, IP and reason.
 */
const reason = z.string().trim().min(3, "Give a reason (kept in the audit log)").max(500);
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("suspend_user"), userId: z.string().min(1), reason }),
  z.object({ action: z.literal("unsuspend_user"), userId: z.string().min(1), reason }),
  z.object({ action: z.literal("suspend_workspace"), workspaceId: z.string().min(1), reason }),
  z.object({ action: z.literal("unsuspend_workspace"), workspaceId: z.string().min(1), reason }),
  z.object({ action: z.literal("grant_credits"), workspaceId: z.string().min(1), amount: z.number().int().min(-100000).max(100000).refine((n) => n !== 0), reason }),
  z.object({ action: z.literal("set_plan"), workspaceId: z.string().min(1), plan: z.enum(PLAN_ORDER as unknown as [string, ...string[]]), reason }),
  z.object({ action: z.literal("moderate"), itemId: z.string().min(1), decision: z.enum(["cleared", "taken_down"]), reason }),
  z.object({ action: z.literal("cancel_render"), renderId: z.string().min(1), reason }),
  z.object({ action: z.literal("retry_render"), renderId: z.string().min(1), reason }),
  z.object({ action: z.literal("reconcile_jobs"), reason }),
  z.object({
    action: z.literal("set_model"),
    modelId: z.string().regex(/^[a-z0-9.\-]+$/),
    status: z.enum(["up", "degraded", "down"]).optional(),
    credits: z.number().min(0).max(100000).optional(),
    priority: z.number().int().min(-50).max(50).optional(),
    reason,
  }),
  z.object({ action: z.literal("clear_model"), modelId: z.string().regex(/^[a-z0-9.\-]+$/), reason }),
  z.object({ action: z.literal("set_flag"), key: z.string().refine(isFlagKey, "unknown flag"), enabled: z.enum(["on", "off", "default"]), reason }),
  z.object({ action: z.literal("hide_lesson"), lessonId: z.string().min(3).max(60), hidden: z.enum(["yes", "no"]), reason }),
]);

export async function POST(req: Request) {
  const g = await guardAdmin();
  if (g.error) return g.error;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues.map((i) => i.message).join("; ") }, { status: 400 });
  const b = p.data;
  const db = await getDb();
  const ip = clientIp(req);
  const actor = { actorId: g.user.id, actorEmail: g.user.email, ip };
  const log = (action: string, targetType: string, targetId: string | null, detail: Record<string, unknown> = {}, workspaceId?: string) =>
    audit(db, { ...actor, action, targetType, targetId: targetId ?? undefined, workspaceId, detail: { reason: b.reason, ...detail } });
  try {
    switch (b.action) {
      case "suspend_user":
      case "unsuspend_user": {
        if (b.userId === g.user.id) return Response.json({ error: "You cannot suspend yourself" }, { status: 400 });
        const on = b.action === "suspend_user";
        await db.update(tables.users).set({ suspendedAt: on ? new Date() : null }).where(eq(tables.users.id, b.userId));
        if (on) await db.delete(tables.sessions).where(eq(tables.sessions.userId, b.userId)); // signed out everywhere
        await log(`admin.${b.action}`, "user", b.userId);
        break;
      }
      case "suspend_workspace":
      case "unsuspend_workspace": {
        const on = b.action === "suspend_workspace";
        await db.update(tables.workspaces).set({ suspendedAt: on ? new Date() : null, suspendedReason: on ? b.reason : null }).where(eq(tables.workspaces.id, b.workspaceId));
        await log(`admin.${b.action}`, "workspace", b.workspaceId, {}, b.workspaceId);
        break;
      }
      case "grant_credits":
        await adminGrant(db, { workspaceId: b.workspaceId, amount: b.amount, reason: b.reason, actorId: g.user.id, actorEmail: g.user.email, ip });
        break;
      case "set_plan":
        await setPlan(db, b.workspaceId, b.plan as (typeof PLAN_ORDER)[number], { actorId: g.user.id, source: `admin: ${b.reason}` });
        await log("admin.set_plan", "workspace", b.workspaceId, { plan: b.plan }, b.workspaceId);
        break;
      case "moderate":
        await resolveItem(db, { itemId: b.itemId, decision: b.decision, actorId: g.user.id, actorEmail: g.user.email, note: b.reason, ip });
        break;
      case "cancel_render":
        if (!(await cancelRender(b.renderId))) return Response.json({ error: "Only a queued render can be cancelled" }, { status: 409 });
        await log("admin.cancel_render", "render", b.renderId);
        break;
      case "retry_render":
        if (!(await retryRender(b.renderId))) return Response.json({ error: "Only a failed render with its job file can be retried" }, { status: 409 });
        await log("admin.retry_render", "render", b.renderId);
        break;
      case "set_model": {
        const m = loadRegistry().find((x) => x.id === b.modelId);
        if (!m) return Response.json({ error: "Unknown model" }, { status: 404 });
        const patch = {
          ...(b.status ? { status: b.status } : {}),
          ...(b.credits !== undefined ? { pricing: { unit: m.pricing.unit, credits: b.credits } } : {}),
          ...(b.priority !== undefined ? { priority: b.priority } : {}),
        };
        if (!Object.keys(patch).length) return Response.json({ error: "Nothing to change" }, { status: 400 });
        await setModelOverride(b.modelId, patch, g.user.id);
        await log("admin.set_model", "model", b.modelId, patch);
        break;
      }
      case "hide_lesson": {
        // A hidden lesson is never recalled by any Davin (e.g. it came from a video that was taken down).
        await hideLesson(b.lessonId, b.hidden === "yes");
        await log("admin.hide_lesson", "lesson", b.lessonId, { hidden: b.hidden });
        break;
      }
      case "clear_model":
        await setModelOverride(b.modelId, null, g.user.id);
        await log("admin.clear_model", "model", b.modelId);
        break;
      case "set_flag": {
        const key = b.key as keyof typeof FLAGS;
        if (b.enabled === "default") await resetFlag(key);
        else await setFlag(key, b.enabled === "on");
        await log("admin.set_flag", "flag", key, { enabled: b.enabled });
        break;
      }
      case "reconcile_jobs": {
        const r = await reconcileJobs();
        await log("admin.reconcile_jobs", "gen_jobs", null, r as unknown as Record<string, unknown>);
        return Response.json({ ok: true, ...r });
      }
    }
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
