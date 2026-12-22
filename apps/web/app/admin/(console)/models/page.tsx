import { activeModels, modelHealth } from "@kvaos/agent";
import { loadRegistry, missingEnv } from "@kvaos/adapters";
import { getDb, tables } from "@kvaos/db";
import { AdminAction } from "@/components/admin/AdminAction";

export const dynamic = "force-dynamic";

/**
 * Model registry: what the router can use right now. An admin can switch a model off (down), mark it degraded,
 * change its price in credits, or move it up/down the fallback order (priority, added to the router score).
 * Overrides are stored over the YAML in `model_overrides`; "Clear" goes back to the YAML.
 */
export default async function AdminModels() {
  const [models, health, overrides] = await Promise.all([activeModels(), modelHealth(), (await getDb()).select().from(tables.modelOverrides)]);
  const yaml = Object.fromEntries(loadRegistry().map((m) => [m.id, m]));
  const over = Object.fromEntries(overrides.map((o) => [o.modelId, o]));
  const kinds = [...new Set(models.map((m) => m.kind))];
  return (
    <>
      <h1 className="text-2xl font-bold">Model registry</h1>
      <p className="max-w-3xl text-sm text-muted">
        The router ranks models per request by quality, price and speed, then by <b>priority</b> (−50 … +50, higher = tried first). The ranked list is the fallback chain:
        when a job fails, the next model is tried. <b>down</b> removes a model from routing at once; <b>degraded</b> pushes it down.
      </p>
      {kinds.map((kind) => {
        const list = models.filter((m) => m.kind === kind).sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.id.localeCompare(b.id));
        return (
          <section key={kind} className="space-y-2">
            <h2 className="text-lg font-bold capitalize">{kind}</h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-muted"><th className="py-2">Model</th><th>Status</th><th>Price</th><th>Priority</th><th>Change</th></tr>
                </thead>
                <tbody>
                  {list.map((m) => {
                    const env = missingEnv(m);
                    const h = health[m.id];
                    const o = over[m.id];
                    return (
                      <tr key={m.id} className="border-b border-line/60 align-top" data-model={m.id}>
                        <td className="py-2">
                          <b>{m.name}</b> <span className="text-xs text-muted">{m.provider}{m.free ? " · free" : ""}</span>
                          <br /><code className="text-xs">{m.id}</code>
                          {o ? <><br /><span className="text-xs text-warning">override by {o.updatedBy ?? "?"} · {new Date(o.updatedAt).toLocaleString()}</span></> : null}
                        </td>
                        <td>
                          <span className={m.status === "down" || env ? "text-danger" : m.status === "degraded" || h?.status === "degraded" ? "text-warning" : "text-success"}>{env ? "down" : m.status}</span>
                          {env ? <><br /><span className="text-xs text-muted">{env}</span></> : h?.reason ? <><br /><span className="text-xs text-muted">{h.reason}</span></> : null}
                        </td>
                        <td>{m.pricing.credits} / {m.pricing.unit}{yaml[m.id] && yaml[m.id]!.pricing.credits !== m.pricing.credits ? <span className="text-xs text-muted"> (YAML {yaml[m.id]!.pricing.credits})</span> : null}</td>
                        <td>{m.priority ?? 0}</td>
                        <td className="space-y-1">
                          <AdminAction body={{ action: "set_model", modelId: m.id }} label="Save" numbers={["credits", "priority"]}>
                            <select name="status" aria-label={`Status of ${m.id}`} defaultValue="" className="input w-28 py-1 text-xs">
                              <option value="">status…</option><option value="up">up</option><option value="degraded">degraded</option><option value="down">down</option>
                            </select>
                            <input name="credits" type="number" min={0} step="any" placeholder="credits" aria-label={`Credits for ${m.id}`} className="input w-20 py-1 text-xs" />
                            <input name="priority" type="number" min={-50} max={50} step={1} placeholder="priority" aria-label={`Priority of ${m.id}`} className="input w-20 py-1 text-xs" />
                          </AdminAction>
                          {o ? <AdminAction body={{ action: "clear_model", modelId: m.id }} label="Clear override" /> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </>
  );
}
