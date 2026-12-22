import { activeModels, modelHealth, setModelOverride } from "@kvaos/agent";
import { missingEnv, ModelOverrideSchema } from "@kvaos/adapters";
import { guardUser } from "@/lib/server/gen";
import { guardAdmin } from "@/lib/server/guard";
import { audit } from "@kvaos/agent";
import { getDb } from "@kvaos/db";

/** The model registry as the router sees it now: YAML + admin overrides + health + missing keys. */
export async function GET() {
  const g = await guardUser();
  if (g.error) return g.error;
  const [models, health] = await Promise.all([activeModels(), modelHealth()]);
  return Response.json({
    models: models.map((m) => {
      const env = missingEnv(m);
      const h = health[m.id];
      const status = env || m.status === "down" || h?.status === "down" ? "down" : m.status === "degraded" || h?.status === "degraded" ? "degraded" : "up";
      return { id: m.id, name: m.name, provider: m.provider, kind: m.kind, modes: m.modes, maxDurationSec: m.maxDurationSec, aspects: m.aspects, pricing: m.pricing, free: m.free, notes: m.notes, latencyP50Sec: m.latencyP50Sec, priority: m.priority, adminStatus: m.status, status, reason: env ?? h?.reason ?? (m.status !== "up" ? "set by admin" : undefined) };
    }),
  });
}

/** Platform admin (2FA) override: { modelId, patch } or { modelId, patch: null } to remove. The registry is global. */
export async function PUT(req: Request) {
  const g = await guardAdmin();
  if (g.error) return g.error;
  const body = (await req.json().catch(() => null)) as { modelId?: string; patch?: unknown } | null;
  if (!body?.modelId || !/^[a-z0-9.\-]+$/.test(body.modelId)) return Response.json({ error: "modelId required" }, { status: 400 });
  if (body.patch === null) {
    await setModelOverride(body.modelId, null, g.user.id);
    await audit(await getDb(), { actorId: g.user.id, actorEmail: g.user.email, action: "model.override_clear", targetType: "model", targetId: body.modelId });
    return Response.json({ ok: true });
  }
  const p = ModelOverrideSchema.safeParse(body.patch);
  if (!p.success) return Response.json({ error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  await setModelOverride(body.modelId, p.data, g.user.id);
  await audit(await getDb(), { actorId: g.user.id, actorEmail: g.user.email, action: "model.override", targetType: "model", targetId: body.modelId, detail: p.data as Record<string, unknown> });
  return Response.json({ ok: true });
}