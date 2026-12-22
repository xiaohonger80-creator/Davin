"use client";
import { useCallback, useEffect, useState } from "react";
import { api, type Dict } from "./common";

type Pub = { id: string; platform: string; status: string; request: { title: string; description: string; tags: string[]; privacy: string; preparedBy?: string }; scheduledAt: string | null; resultUrl: string | null; error: string | null; approvedAt: string | null; createdAt: string };
type Data = { accounts: Record<string, boolean>; publications: Pub[] };
type RenderLite = { id: string; tier: string; status: string; createdAt: string };

const PLATFORMS = [
  { id: "youtube", label: "YouTube" },
  { id: "tiktok", label: "TikTok" },
  { id: "facebook", label: "Facebook" },
];

/** Publish: drafts (from the user or Davin) are uploaded only after a person approves each one here. */
export function Publish({ projectId, L, renders, canPublish }: { projectId: string; L: Dict; renders: RenderLite[]; canPublish: boolean }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Pub | null>(null);
  const done = renders.filter((r) => r.status === "done");
  const [form, setForm] = useState({ platform: "youtube", renderId: "", title: "", description: "", tags: "", privacy: "private", scheduledAt: "" });
  const load = useCallback(async () => setD(await api<Data>(`/api/projects/${projectId}/publications`)), [projectId]);
  useEffect(() => void load().catch((e) => setErr((e as Error).message)), [load]);
  const post = async (json: Record<string, unknown>) => {
    setErr(null);
    setBusy(true);
    try {
      await api(`/api/projects/${projectId}/publications`, { method: "POST", json });
      await load();
      return true;
    } catch (e) {
      setErr((e as Error).message);
      await load().catch(() => {});
      return false;
    } finally {
      setBusy(false);
    }
  };
  if (!d) return <div className="text-sm text-muted">{err ?? "…"}</div>;
  const renderId = form.renderId || done[0]?.id || "";
  return (
    <section aria-labelledby="pub-h" className="space-y-3">
      <h2 id="pub-h" className="text-lg font-semibold">{L["export.publish"]}</h2>
      <p className="text-sm text-muted">{L["export.publishHint"]}</p>
      <ul className="flex flex-wrap gap-2 text-xs">
        {PLATFORMS.map((p) => (
          <li key={p.id} className={`rounded-full px-2 py-0.5 ${d.accounts[p.id] ? "bg-success/15 text-success" : "bg-surface-2 text-muted"}`}>
            {p.label}: {d.accounts[p.id] ? L["export.connected"] : L["export.notConnected"]}
          </li>
        ))}
      </ul>
      {err ? <div role="alert" className="rounded-lg bg-danger/10 p-2 text-sm text-danger">{err}</div> : null}
      <form
        className="card grid gap-2 p-3 text-sm sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await post({
            action: "prepare",
            platform: form.platform,
            renderId,
            title: form.title,
            description: form.description,
            tags: form.tags.split(/[,\s]+/).map((t) => t.replace(/^#/, "")).filter(Boolean),
            privacy: form.privacy,
            scheduledAt: form.scheduledAt ? new Date(form.scheduledAt).toISOString() : undefined,
          });
          if (ok) setForm((f) => ({ ...f, title: "", description: "", tags: "" }));
        }}
      >
        <label>{L["export.platform"]}
          <select className="input mt-1 w-full" value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })}>
            {PLATFORMS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <label>{L["export.renderToPost"]}
          <select className="input mt-1 w-full" value={renderId} onChange={(e) => setForm({ ...form, renderId: e.target.value })} required>
            {done.map((r) => <option key={r.id} value={r.id}>{r.tier} · {new Date(r.createdAt).toLocaleString()}</option>)}
          </select>
        </label>
        <label className="sm:col-span-2">{L["export.postTitle"]}
          <input className="input mt-1 w-full" value={form.title} maxLength={150} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
        </label>
        <label className="sm:col-span-2">{L["export.postDescription"]}
          <textarea className="input mt-1 w-full" rows={3} value={form.description} maxLength={4000} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <span className="text-xs text-muted">{L["export.sourcesAdded"]}</span>
        </label>
        <label>{L["export.hashtags"]}
          <input className="input mt-1 w-full" value={form.tags} placeholder="#Cambodia #ខ្មែរ" onChange={(e) => setForm({ ...form, tags: e.target.value })} />
        </label>
        <label>{L["export.privacy"]}
          <select className="input mt-1 w-full" value={form.privacy} onChange={(e) => setForm({ ...form, privacy: e.target.value })}>
            <option value="private">{L["export.private"]}</option>
            <option value="unlisted">{L["export.unlisted"]}</option>
            <option value="public">{L["export.public"]}</option>
          </select>
        </label>
        <label>{L["export.schedule"]}
          <input className="input mt-1 w-full" type="datetime-local" value={form.scheduledAt} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} />
        </label>
        <div className="flex items-end">
          <button className="btn btn-primary w-full px-3 py-1" disabled={busy || !canPublish || !renderId}>{L["export.prepareDraft"]}</button>
        </div>
      </form>

      <ul className="space-y-2 text-sm">
        {d.publications.map((p) => (
          <li key={p.id} className="card space-y-1 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{PLATFORMS.find((x) => x.id === p.platform)?.label}: {p.request.title}</span>
              <span className={p.status === "published" ? "text-success" : p.status === "failed" ? "text-danger" : "text-accent"}>{L[`export.st.${p.status}`] ?? p.status}</span>
            </div>
            <div className="text-xs text-muted">
              {p.request.privacy}{p.scheduledAt ? ` · ⏰ ${new Date(p.scheduledAt).toLocaleString()}` : ""}{p.request.preparedBy === "davin" ? " · Davin" : ""}
            </div>
            <details className="text-xs"><summary className="cursor-pointer text-muted">{L["export.postDescription"]}</summary><pre className="mt-1 whitespace-pre-wrap">{p.request.description}</pre></details>
            {p.resultUrl ? <a className="text-accent underline" href={p.resultUrl} target="_blank" rel="noreferrer">{p.resultUrl}</a> : null}
            {p.error ? <p className={`text-xs ${p.status === "failed" ? "text-danger" : "text-muted"}`}>{p.error}</p> : null}
            {p.status === "awaiting_approval" || p.status === "scheduled" ? (
              <div className="flex gap-2 pt-1">
                {p.status === "awaiting_approval" ? (
                  <button className="btn btn-primary px-3 py-1 text-xs" disabled={busy || !canPublish || !d.accounts[p.platform]} title={d.accounts[p.platform] ? "" : L["export.notConnected"]} onClick={() => setConfirm(p)}>
                    ✅ {L["export.approvePost"]}
                  </button>
                ) : null}
                <button className="btn px-3 py-1 text-xs" disabled={busy} onClick={() => void post({ action: "cancel", publicationId: p.id })}>{L["export.cancel"]}</button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>

      {confirm ? (
        <div role="dialog" aria-modal="true" aria-labelledby="pub-confirm" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="card w-full max-w-lg space-y-3 p-4 text-sm">
            <h2 id="pub-confirm" className="text-lg font-semibold">{L["export.confirmPost"]} {PLATFORMS.find((x) => x.id === confirm.platform)?.label}?</h2>
            <p><b>{confirm.request.title}</b> · {confirm.request.privacy}{confirm.scheduledAt ? ` · ⏰ ${new Date(confirm.scheduledAt).toLocaleString()}` : ""}</p>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-surface-2 p-2 text-xs">{confirm.request.description}</pre>
            <div className="flex justify-end gap-2">
              <button className="btn px-3 py-1" onClick={() => setConfirm(null)}>{L["export.cancel"]}</button>
              <button className="btn btn-primary px-3 py-1" disabled={busy} onClick={() => { const id = confirm.id; setConfirm(null); void post({ action: "approve", publicationId: id, confirm: true }); }}>{L["export.approveAndPost"]}</button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
