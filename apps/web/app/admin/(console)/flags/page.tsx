import { listFlags } from "@kvaos/agent";
import { AdminAction } from "@/components/admin/AdminAction";

export const dynamic = "force-dynamic";

/** Kill switches: turn a risky feature off without a deploy (every instance follows within 15 s). */
export default async function AdminFlags() {
  const flags = await listFlags();
  return (
    <>
      <h1 className="text-2xl font-bold">Feature flags</h1>
      <p className="max-w-3xl text-sm text-muted">Use these during an incident (see docs/runbooks). Each change needs a reason and is written to the audit log.</p>
      <table className="w-full text-left text-sm">
        <thead><tr className="border-b border-line text-muted"><th className="py-2">Flag</th><th>State</th><th>Change</th></tr></thead>
        <tbody>
          {flags.map((f) => (
            <tr key={f.key} className="border-b border-line/60 align-top" data-flag={f.key}>
              <td className="py-2"><b>{f.label}</b> <code className="text-xs">{f.key}</code><br /><span className="text-xs text-muted">{f.help}</span></td>
              <td><span className={f.enabled ? "text-success" : "text-danger"}>{f.enabled ? "on" : "off"}</span>{f.overridden ? <span className="text-xs text-muted"> (set)</span> : <span className="text-xs text-muted"> (default)</span>}</td>
              <td>
                <AdminAction body={{ action: "set_flag", key: f.key }} label="Apply" danger={f.enabled}>
                  <select name="enabled" aria-label={`New state of ${f.key}`} defaultValue={f.enabled ? "off" : "on"} className="input w-24 py-1 text-xs">
                    <option value="on">on</option><option value="off">off</option><option value="default">default</option>
                  </select>
                </AdminAction>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
