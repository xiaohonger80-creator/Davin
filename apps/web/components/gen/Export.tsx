"use client";
import { useCallback, useEffect, useState } from "react";
import { api, type Dict } from "./common";
import { Publish } from "./Publish";

type Plan = { tier: string; label: string; prores: boolean; width: number; height: number; fps: number; frames: number; codec: string; time: string; size: string; basis: { samples: number; calibrated: boolean }; notes: string[] };
type Render = { id: string; tier: string; status: string; stage: string | null; progress: number; etaSec?: number | null; error: string | null; seconds: number | null; createdAt: string; probe: { durationSec: number; video?: { width: number; height: number; fps: number; profile?: string } } | null };
type DFile = { name: string; kind: string; bytes: number; sha256?: string; url: string };
type Delivery = { id: string; renderId: string; createdAt: string; files: DFile[] };
type Share = { id: string; kind: "watch" | "review"; renderId: string | null; enabled: boolean; expiresAt: string | null; createdAt: string };
type Data = { version: number | null; plans: Plan[]; renders: Render[]; deliveries: Delivery[]; shares: Share[] };

const mb = (b: number) => (b < 1e6 ? `${Math.round(b / 1e3)} KB` : b < 1e9 ? `${(b / 1e6).toFixed(1)} MB` : `${(b / 1e9).toFixed(2)} GB`);
const eta = (s?: number | null) => (!s ? "" : s >= 90 ? `~${Math.round(s / 60)} min` : `~${Math.round(s)} s`);

export function Export({ projectId, L, canRender }: { projectId: string; L: Dict; canRender: boolean }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Plan | null>(null);
  const load = useCallback(async () => {
    try {
      setD(await api<Data>(`/api/projects/${projectId}/export`));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [projectId]);
  useEffect(() => void load(), [load]);

  // Live progress of running renders over SSE.
  const running = d?.renders.filter((r) => r.status === "queued" || r.status === "rendering").map((r) => r.id).join(",") ?? "";
  useEffect(() => {
    if (!running) return;
    const sources = running.split(",").map((id) => {
      const es = new EventSource(`/api/renders/${id}/events`);
      es.onmessage = (e) => {
        const next = JSON.parse(e.data) as Render;
        setD((x) => (x ? { ...x, renders: x.renders.map((r) => (r.id === next.id ? { ...r, ...next } : r)) } : x));
        if (next.status === "done" || next.status === "failed") {
          es.close();
          void load();
        }
      };
      es.onerror = () => es.close();
      return es;
    });
    return () => sources.forEach((s) => s.close());
  }, [running, load]);

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setErr(null);
    setBusy(key);
    try {
      await fn();
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const startRender = (p: Plan) =>
    act(`r:${p.tier}:${p.prores}`, async () => {
      setConfirm(null);
      await api(`/api/projects/${projectId}/renders`, { method: "POST", json: { tier: p.tier, prores: p.prores || undefined } });
    });
  const post = (json: Record<string, unknown>) => api(`/api/projects/${projectId}/export`, { method: "POST", json });

  if (!d) return <div className="text-sm text-muted">{err ?? "…"}</div>;
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <div className="space-y-6">
      {err ? <div role="alert" className="rounded-lg bg-danger/10 p-2 text-sm text-danger">{err}</div> : null}

      <section aria-labelledby="ex-tiers" className="space-y-2">
        <h2 id="ex-tiers" className="text-lg font-semibold">{L["export.tiers"]}</h2>
        <p className="text-sm text-muted">{L["export.tiersHint"]}</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {d.plans.map((p) => (
            <article key={`${p.tier}${p.prores}`} className="card space-y-1 p-3 text-sm">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-semibold">{p.prores ? `${p.label} · ProRes` : p.label}</h3>
                <span className="text-xs text-muted">{p.width}×{p.height} · {p.fps} fps</span>
              </div>
              <div className="text-xs text-muted">{p.codec}</div>
              <dl className="grid grid-cols-2 gap-x-2 text-xs">
                <dt className="text-muted">{L["export.time"]}</dt><dd>{p.time}</dd>
                <dt className="text-muted">{L["export.size"]}</dt><dd>~{p.size}</dd>
                <dt className="text-muted">{L["export.basis"]}</dt><dd>{p.basis.calibrated ? L["export.calibrated"] : `${p.basis.samples} ${L["export.pastRenders"]}`}</dd>
              </dl>
              <button className="btn btn-primary mt-1 w-full px-2 py-1 text-xs" disabled={!canRender || !!busy} title={canRender ? "" : L["export.verifyFirst"]} onClick={() => (p.tier === "draft" || p.tier === "social" ? void startRender(p) : setConfirm(p))}>
                {L["export.render"]}
              </button>
            </article>
          ))}
        </div>
      </section>

      {confirm ? (
        <div role="dialog" aria-modal="true" aria-labelledby="ex-confirm" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="card w-full max-w-md space-y-3 p-4 text-sm">
            <h2 id="ex-confirm" className="text-lg font-semibold">{L["export.confirmTitle"]}: {confirm.label}{confirm.prores ? " · ProRes" : ""}</h2>
            <p>{confirm.width}×{confirm.height} · {confirm.fps} fps · {confirm.frames.toLocaleString()} {L["export.frames"]} · {confirm.codec}</p>
            <p><b>{L["export.time"]}:</b> {confirm.time} · <b>{L["export.size"]}:</b> ~{confirm.size}</p>
            <ul className="list-disc space-y-1 pl-5 text-xs text-muted">{confirm.notes.map((n) => <li key={n}>{n}</li>)}</ul>
            <div className="flex justify-end gap-2">
              <button className="btn px-3 py-1" onClick={() => setConfirm(null)}>{L["export.cancel"]}</button>
              <button className="btn btn-primary px-3 py-1" onClick={() => void startRender(confirm)}>{L["export.start"]}</button>
            </div>
          </div>
        </div>
      ) : null}

      <section aria-labelledby="ex-renders" className="space-y-2">
        <h2 id="ex-renders" className="text-lg font-semibold">{L["export.renders"]}</h2>
        <ul className="space-y-2">
          {d.renders.length === 0 ? <li className="text-sm text-muted">—</li> : null}
          {d.renders.map((r) => {
            const pkg = d.deliveries.filter((x) => x.renderId === r.id);
            return (
              <li key={r.id} className="card space-y-2 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{r.tier} <span className="text-xs text-muted">{new Date(r.createdAt).toLocaleString()}</span></span>
                  <span className={r.status === "failed" ? "text-danger" : r.status === "done" ? "text-success" : "text-accent"}>
                    {r.status === "rendering" ? `${r.stage ?? ""} ${Math.round(r.progress * 100)}% ${eta(r.etaSec)}` : r.status}
                  </span>
                </div>
                {r.status === "rendering" || r.status === "queued" ? (
                  <div className="h-1.5 overflow-hidden rounded bg-bg" role="progressbar" aria-valuenow={Math.round(r.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
                    <div className="h-full bg-gradient-to-r from-accent to-primary" style={{ width: `${Math.round(r.progress * 100)}%` }} />
                  </div>
                ) : null}
                {r.status === "failed" ? <pre className="max-h-24 overflow-auto whitespace-pre-wrap text-xs text-danger">{r.error}</pre> : null}
                {r.status === "done" ? (
                  <>
                    <div className="text-xs text-muted">
                      {r.probe?.video ? `${r.probe.video.width}×${r.probe.video.height} · ${r.probe.video.fps} fps${r.probe.video.profile ? ` · ${r.probe.video.profile}` : ""} · ` : ""}
                      {r.probe?.durationSec?.toFixed(1)} s{r.seconds ? ` · ${L["export.took"]} ${Math.round(r.seconds)} s` : ""}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <a className="btn px-2 py-1 text-xs" href={`/api/renders/${r.id}/file?download`}>⬇ {L["export.video"]}</a>
                      <button className="btn px-2 py-1 text-xs" disabled={!!busy} onClick={() => void act(`d:${r.id}`, () => post({ action: "deliver", renderId: r.id }))}>
                        {busy === `d:${r.id}` ? "…" : `📦 ${L["export.package"]}`}
                      </button>
                      <button className="btn px-2 py-1 text-xs" disabled={!!busy} onClick={() => void act(`s:${r.id}:review`, () => post({ action: "share", kind: "review", renderId: r.id }))}>🔗 {L["export.reviewLink"]}</button>
                      <button className="btn px-2 py-1 text-xs" disabled={!!busy} onClick={() => void act(`s:${r.id}:watch`, () => post({ action: "share", kind: "watch", renderId: r.id }))}>🌐 {L["export.watchPage"]}</button>
                    </div>
                    {pkg.map((p) => (
                      <div key={p.id} className="rounded-lg bg-surface-2 p-2">
                        <div className="mb-1 text-xs text-muted">📦 {new Date(p.createdAt).toLocaleString()} · {L["export.linksExpire"]}</div>
                        <ul className="grid gap-1 sm:grid-cols-2">
                          {p.files.map((f) => (
                            <li key={f.name} className="flex items-center justify-between gap-2 text-xs">
                              <a className="truncate text-accent underline" href={f.url}>{f.name}</a>
                              <span className="shrink-0 text-muted">{mb(f.bytes)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="ex-shares" className="space-y-2">
        <h2 id="ex-shares" className="text-lg font-semibold">{L["export.shares"]}</h2>
        <ul className="space-y-2 text-sm">
          {d.shares.length === 0 ? <li className="text-muted">—</li> : null}
          {d.shares.map((s) => {
            const url = `${origin}${s.kind === "watch" ? "/v/" : "/review/"}${s.id}`;
            return (
              <li key={s.id} className="card flex flex-wrap items-center justify-between gap-2 p-2">
                <span>{s.kind === "watch" ? "🌐" : "🔗"} <a className={`underline ${s.enabled ? "text-accent" : "text-muted line-through"}`} href={url} target="_blank" rel="noreferrer">{url}</a></span>
                <span className="flex gap-2">
                  <button className="btn px-2 py-0.5 text-xs" onClick={() => void navigator.clipboard?.writeText(url)}>{L["export.copy"]}</button>
                  <button className="btn px-2 py-0.5 text-xs" disabled={!!busy} onClick={() => void act(`t:${s.id}`, () => post({ action: "toggleShare", shareId: s.id, enabled: !s.enabled }))}>{s.enabled ? L["export.turnOff"] : L["export.turnOn"]}</button>
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      <Publish projectId={projectId} L={L} renders={d.renders} canPublish={canRender} />
    </div>
  );
}
