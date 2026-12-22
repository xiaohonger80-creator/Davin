"use client";
import { useCallback, useEffect, useState } from "react";
import { api, type Dict } from "./common";

type V = { id: string; name: string; active: boolean; version: number; note: string; durationSec: number; aspect: string; shots: number; hook: string | null; cta: string | null; music: string[] };

export function Variants({ projectId, L }: { projectId: string; L: Dict }) {
  const [list, setList] = useState<V[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setList((await api<{ variants: V[] }>(`/api/projects/${projectId}/variants`)).variants);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [projectId]);
  useEffect(() => void load(), [load]);
  const act = async (json: Record<string, unknown>) => {
    setErr(null);
    setBusy(true);
    try {
      await api(`/api/projects/${projectId}/variants`, { method: "POST", json });
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!list) return <div className="text-sm text-muted">…</div>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{L["var.hint"]}</p>
      <button className="btn btn-primary px-3 py-1 text-sm" disabled={busy} onClick={() => void act({ action: "create" })}>＋ {L["var.new"]}</button>
      {err ? <div role="alert" className="rounded-lg bg-danger/10 p-2 text-sm text-danger">{err}</div> : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((v) => (
          <article key={v.id} className={`card space-y-2 p-3 ${v.active ? "ring-2 ring-accent" : ""}`} aria-current={v.active ? "true" : undefined}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">{v.name}</h2>
              {v.active ? <span className="rounded bg-accent/15 px-2 py-0.5 text-xs text-accent">{L["var.active"]}</span> : null}
            </div>
            {v.note ? <p className="text-xs text-muted">{v.note}</p> : null}
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-muted">{L["var.length"]}</dt><dd>{v.durationSec.toFixed(1)} s · {v.aspect}</dd>
              <dt className="text-muted">{L["var.shots"]}</dt><dd>{v.shots}</dd>
              <dt className="text-muted">{L["var.hook"]}</dt><dd className="break-words">{v.hook ?? "—"}</dd>
              <dt className="text-muted">CTA</dt><dd className="break-words">{v.cta ?? "—"}</dd>
              <dt className="text-muted">{L["var.music"]}</dt><dd className="break-all text-xs">{v.music.map((m) => m.split("/").pop()).join(", ") || "—"}</dd>
            </dl>
            <div className="flex flex-wrap gap-2 pt-1">
              {v.active ? (
                <a className="btn px-2 py-1 text-xs" href={`/app/p/${projectId}`}>{L["var.edit"]}</a>
              ) : (
                <button className="btn px-2 py-1 text-xs" disabled={busy} onClick={() => void act({ action: "switch", variantId: v.id })}>{L["var.switch"]}</button>
              )}
              {list.length > 1 ? (
                <button className="text-xs text-danger underline" disabled={busy} onClick={() => confirm(`${L["var.delete"]} “${v.name}”?`) && void act({ action: "delete", variantId: v.id })}>{L["var.delete"]}</button>
              ) : null}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}