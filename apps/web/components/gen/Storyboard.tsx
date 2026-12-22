"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, PresetPicker, usePresets, type Dict, type Guard } from "./common";

type Shot = {
  id: string;
  idx: number;
  title: string;
  prompt: string;
  dialogue: string;
  durationSec: number;
  aspect: string;
  cameraPreset: string | null;
  vfxPreset: string | null;
  entityIds: string[];
  preference: string;
  imageModel: string | null;
  videoModel: string | null;
  keyframeAssetId: string | null;
  clipAssetId: string | null;
  variants: string[];
  status: string;
  approved: boolean;
  costCredits: number;
  error: string | null;
  meta: { face?: { score: number | null; same: boolean | null }; stillOnly?: boolean; imageModelUsed?: string; videoModelUsed?: string };
  estimate: { credits: number; imageModel: string | null; videoModel: string | null; etaSec: number };
};
type Asset = { id: string; path: string; kind: string; provenance: { model?: string; seed?: number; costCredits?: number; prompt?: string } | null };
type Ent = { id: string; type: string; name: string; personBased: boolean; consent: boolean; thumb: string | null };
type Data = { shots: Shot[]; assets: Record<string, Asset>; entities: Ent[]; running: number };
type Draft = { title: string; prompt: string; dialogue: string; durationSec: number; cameraPreset: string | null; vfxPreset: string | null; entityIds: string[]; stillOnly: boolean };

const blank = (): Draft => ({ title: "", prompt: "", dialogue: "", durationSec: 4, cameraPreset: "slow_push_in", vfxPreset: null, entityIds: [], stillOnly: false });

export function Storyboard({ projectId, L, locale }: { projectId: string; L: Dict; locale: "km" | "en" }) {
  const [data, setData] = useState<Data | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState<{ label: string; total: number; guard: Guard; body: Record<string, unknown> } | null>(null);
  const [busy, setBusy] = useState(false);
  const presets = usePresets();
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const file = (p: string) => `/api/files/${projectId}/${p}`;

  const load = useCallback(async () => {
    try {
      const d = await api<Data>(`/api/projects/${projectId}/storyboard`);
      setData(d);
      return d;
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live refresh while anything generates.
  useEffect(() => {
    const live = !!data && (data.running > 0 || data.shots.some((s) => s.status === "generating"));
    if (live && !timer.current) timer.current = setInterval(() => void load(), 3000);
    if (!live && timer.current) (clearInterval(timer.current), (timer.current = null));
    return () => {
      if (timer.current) (clearInterval(timer.current), (timer.current = null));
    };
  }, [data, load]);

  const ask = async (label: string, body: Record<string, unknown>) => {
    setErr(null);
    try {
      const r = await api<{ estimate: { total: number }; guard: Guard }>(`/api/projects/${projectId}/storyboard/run`, { method: "POST", json: body });
      setPending({ label, total: r.estimate.total, guard: r.guard, body });
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const approve = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      await api(`/api/projects/${projectId}/storyboard/run`, { method: "POST", json: { ...pending.body, approvedCredits: pending.total } });
      setPending(null);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const patch = async (id: string, body: Record<string, unknown>) => {
    try {
      await api(`/api/projects/${projectId}/storyboard/${id}`, { method: "PATCH", json: body });
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const save = async () => {
    const shots = [
      ...(data?.shots ?? []).map((s) => ({ title: s.title, prompt: s.prompt, dialogue: s.dialogue, durationSec: s.durationSec, cameraPreset: s.cameraPreset, vfxPreset: s.vfxPreset, entityIds: s.entityIds, stillOnly: !!s.meta.stillOnly })),
      ...drafts.filter((d) => d.prompt.trim().length >= 3),
    ];
    if (!shots.length) return;
    try {
      await api(`/api/projects/${projectId}/storyboard`, { method: "POST", json: { shots } });
      setDrafts([]);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  if (!data) return <div className="skeleton h-64 rounded-xl" />;
  const label = (id: string | null, kind: "camera" | "vfx") => {
    const p = presets?.[kind].find((x) => x.id === id);
    return p ? (locale === "km" ? p.km : p.en) : id;
  };
  const pendingShots = data.shots.filter((s) => !s.clipAssetId || s.status === "failed");
  const total = data.shots.reduce((a, s) => a + s.estimate.credits, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm text-muted">
          {data.shots.length} shots · {L["sb.total"]} ~{total} {L["gen.credits"]}
        </div>
        <div className="flex gap-2">
          <Link className="btn px-3 py-1 text-sm" href={`/app/p/${projectId}`}>🎬 {L["sb.openStudio"]}</Link>
          {pendingShots.length ? (
            <button className="btn btn-primary px-3 py-1 text-sm" disabled={data.running > 0} onClick={() => ask(L["sb.generateAll"], {})}>
              ⚡ {L["sb.generateAll"]} ({pendingShots.length})
            </button>
          ) : null}
        </div>
      </div>
      {err ? <div role="alert" className="rounded-lg bg-danger/10 p-2 text-sm text-danger">{err}</div> : null}
      {pending ? (
        <div className="card flex flex-wrap items-center justify-between gap-3 p-3 text-sm" role="dialog" aria-label={L["gen.estimate"]}>
          <div>
            <b>{pending.label}</b> · {L["gen.estimate"]}: <b>{pending.total} {L["gen.credits"]}</b>
            {!pending.guard.allow ? <div className="text-danger">⛔ {L["gen.blocked"]}: {pending.guard.reason}</div> : null}
          </div>
          <div className="flex gap-2">
            <button className="btn px-3 py-1" onClick={() => setPending(null)}>✕</button>
            <button className="btn btn-primary px-3 py-1" disabled={!pending.guard.allow || busy} onClick={approve}>
              ✅ {L["gen.approveSpend"]}
            </button>
          </div>
        </div>
      ) : null}
      {!data.shots.length && !drafts.length ? <p className="text-muted">{L["sb.empty"]}</p> : null}

      <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {data.shots.map((s) => {
          const kf = s.keyframeAssetId ? data.assets[s.keyframeAssetId] : null;
          const clip = s.clipAssetId ? data.assets[s.clipAssetId] : null;
          const prov = (clip ?? kf)?.provenance;
          return (
            <li key={s.id} className={`card space-y-2 p-3 ${s.approved ? "ring-1 ring-success" : ""}`}>
              <div className="relative aspect-video overflow-hidden rounded-lg bg-surface-2">
                {clip ? (
                  <video src={file(clip.path)} poster={kf ? file(kf.path) : undefined} muted loop playsInline controls className="h-full w-full object-cover" />
                ) : kf ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={file(kf.path)} alt={s.title || s.prompt} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center p-3 text-center text-xs text-muted">{s.prompt}</div>
                )}
                <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 text-xs text-white">#{s.idx + 1} · {s.durationSec}s</span>
                {s.status === "generating" ? <span className="absolute inset-x-0 bottom-0 animate-pulse bg-accent/80 px-2 py-0.5 text-xs text-white">{L["gen.running"]}</span> : null}
                {s.status === "failed" ? <span className="absolute inset-x-0 bottom-0 bg-danger/90 px-2 py-0.5 text-xs text-white" title={s.error ?? ""}>{L["gen.failed"]}: {s.error?.slice(0, 80)}</span> : null}
              </div>
              <div className="flex flex-wrap gap-1 text-[11px]">
                {s.cameraPreset ? <span className="rounded bg-accent/15 px-1.5">🎥 {label(s.cameraPreset, "camera")}</span> : null}
                {s.vfxPreset ? <span className="rounded bg-primary/15 px-1.5">✨ {label(s.vfxPreset, "vfx")}</span> : null}
                <span className="rounded bg-surface-2 px-1.5">{s.meta.imageModelUsed ?? s.estimate.imageModel} → {s.meta.stillOnly ? "still" : (s.meta.videoModelUsed ?? s.estimate.videoModel)}</span>
                <span className="rounded bg-surface-2 px-1.5">{s.costCredits ? `${s.costCredits} ✓` : `~${s.estimate.credits}`} {L["gen.credits"]}</span>
                {s.meta.face && s.meta.face.score !== null ? (
                  <span className={`rounded px-1.5 ${s.meta.face.same ? "bg-success/15 text-success" : "bg-warning/15 text-warning"}`}>
                    🙂 {L["sb.face"]} {Math.round(s.meta.face.score * 100)}%
                  </span>
                ) : null}
                {s.entityIds.map((id) => (
                  <span key={id} className="rounded bg-surface-2 px-1.5">👤 {data.entities.find((e) => e.id === id)?.name ?? id}</span>
                ))}
              </div>
              <details>
                <summary className="cursor-pointer text-sm font-semibold">{s.title || s.prompt.slice(0, 50)}</summary>
                <ShotEditor s={s} L={L} locale={locale} entities={data.entities} onSave={(b) => patch(s.id, b)} />
              </details>
              {s.dialogue ? <p className="text-xs text-muted">💬 {s.dialogue}</p> : null}
              {prov?.model ? (
                <p className="text-[10px] text-muted" title={prov.prompt}>
                  {L["gen.provenance"]}: {prov.model} · seed {prov.seed ?? "—"} · {prov.costCredits ?? 0} {L["gen.credits"]}
                </p>
              ) : null}
              {s.variants.length > 1 ? (
                <div className="grid grid-cols-4 gap-1">
                  {s.variants.map((v) =>
                    data.assets[v] ? (
                      <button key={v} onClick={() => patch(s.id, { pickVariant: v })} className={`overflow-hidden rounded ${v === s.keyframeAssetId ? "ring-2 ring-accent" : "opacity-70 hover:opacity-100"}`} title={L["sb.pick"]}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={file(data.assets[v]!.path)} alt="" className="aspect-video w-full object-cover" />
                      </button>
                    ) : null,
                  )}
                </div>
              ) : null}
              <div className="flex flex-wrap gap-1">
                <button className="btn px-2 py-0.5 text-xs" disabled={s.status === "generating"} onClick={() => ask(`#${s.idx + 1} ${L["sb.regenerate"]}`, { shotIds: [s.id] })}>↻ {L["sb.regenerate"]}</button>
                <button className="btn px-2 py-0.5 text-xs" disabled={s.status === "generating"} onClick={() => ask(`#${s.idx + 1} ${L["sb.variants"]}`, { shotIds: [s.id], variants: 4, part: "keyframe" })}>▦ {L["sb.variants"]}</button>
                {s.keyframeAssetId && !s.meta.stillOnly ? (
                  <button className="btn px-2 py-0.5 text-xs" disabled={s.status === "generating"} onClick={() => ask(`#${s.idx + 1} ${L["sb.animate"]}`, { shotIds: [s.id], part: "video" })}>▶ {L["sb.animate"]}</button>
                ) : null}
                <button className={`btn px-2 py-0.5 text-xs ${s.approved ? "text-success" : ""}`} onClick={() => patch(s.id, { approved: !s.approved })}>
                  {s.approved ? `✓ ${L["sb.approved"]}` : L["sb.approve"]}
                </button>
              </div>
            </li>
          );
        })}
      </ol>

      <section className="card space-y-3 p-3">
        {drafts.map((d, i) => (
          <div key={i} className="grid gap-2 border-b border-line pb-3 sm:grid-cols-[1fr_auto]">
            <div className="space-y-2">
              <textarea className="input w-full text-sm" rows={2} placeholder={L["gen.prompt"]} value={d.prompt} onChange={(e) => setDrafts((x) => x.map((y, j) => (j === i ? { ...y, prompt: e.target.value } : y)))} />
              <input className="input w-full text-sm" placeholder={L["sb.dialogue"]} value={d.dialogue} onChange={(e) => setDrafts((x) => x.map((y, j) => (j === i ? { ...y, dialogue: e.target.value } : y)))} />
            </div>
            <div className="w-56 space-y-2">
              <label className="flex items-center gap-2 text-xs">
                {L["sb.duration"]}
                <input type="number" min={1} max={8} className="input w-16 text-xs" value={d.durationSec} onChange={(e) => setDrafts((x) => x.map((y, j) => (j === i ? { ...y, durationSec: Number(e.target.value) } : y)))} />s
              </label>
              <PresetPicker kind="camera" value={d.cameraPreset} locale={locale} L={L} onChange={(v) => setDrafts((x) => x.map((y, j) => (j === i ? { ...y, cameraPreset: v } : y)))} />
              <PresetPicker kind="vfx" value={d.vfxPreset} locale={locale} L={L} onChange={(v) => setDrafts((x) => x.map((y, j) => (j === i ? { ...y, vfxPreset: v } : y)))} />
              <EntityPick entities={data.entities} value={d.entityIds} onChange={(v) => setDrafts((x) => x.map((y, j) => (j === i ? { ...y, entityIds: v } : y)))} L={L} />
            </div>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <button className="btn px-3 py-1 text-sm" onClick={() => setDrafts((d) => [...d, blank()])}>＋ {L["sb.addShot"]}</button>
          {drafts.length ? <button className="btn btn-primary px-3 py-1 text-sm" onClick={save}>💾 {L["sb.save"]}</button> : null}
        </div>
        <p className="text-xs text-muted">{L["gen.noKhmerText"]}</p>
      </section>
    </div>
  );
}

function EntityPick({ entities, value, onChange, L }: { entities: Ent[]; value: string[]; onChange: (v: string[]) => void; L: Dict }) {
  const usable = entities.filter((e) => e.type !== "voice");
  if (!usable.length) return null;
  return (
    <fieldset className="text-xs">
      <legend className="text-muted">{L["sb.characters"]}</legend>
      <div className="flex flex-wrap gap-1">
        {usable.map((e) => (
          <label key={e.id} className={`flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 ${value.includes(e.id) ? "bg-accent/20" : "bg-surface-2"}`} title={e.personBased && !e.consent ? L["lib.consentMissing"] : ""}>
            <input type="checkbox" className="sr-only" checked={value.includes(e.id)} onChange={(ev) => onChange(ev.target.checked ? [...value, e.id] : value.filter((x) => x !== e.id))} />
            {e.name} {e.personBased && !e.consent ? "⚠" : ""}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function ShotEditor({ s, L, locale, entities, onSave }: { s: Shot; L: Dict; locale: "km" | "en"; entities: Ent[]; onSave: (b: Record<string, unknown>) => void }) {
  const [d, setD] = useState({ prompt: s.prompt, dialogue: s.dialogue, durationSec: s.durationSec, cameraPreset: s.cameraPreset, vfxPreset: s.vfxPreset, entityIds: s.entityIds, preference: s.preference });
  return (
    <div className="mt-2 space-y-2">
      <textarea className="input w-full text-xs" rows={3} value={d.prompt} onChange={(e) => setD({ ...d, prompt: e.target.value })} aria-label={L["gen.prompt"]} />
      <input className="input w-full text-xs" value={d.dialogue} placeholder={L["sb.dialogue"]} onChange={(e) => setD({ ...d, dialogue: e.target.value })} />
      <div className="grid grid-cols-2 gap-2">
        <PresetPicker kind="camera" value={d.cameraPreset} locale={locale} L={L} onChange={(v) => setD({ ...d, cameraPreset: v })} />
        <PresetPicker kind="vfx" value={d.vfxPreset} locale={locale} L={L} onChange={(v) => setD({ ...d, vfxPreset: v })} />
        <label className="flex items-center gap-1 text-xs">
          {L["sb.duration"]} <input type="number" min={1} max={8} className="input w-14 text-xs" value={d.durationSec} onChange={(e) => setD({ ...d, durationSec: Number(e.target.value) })} />s
        </label>
        <select className="input text-xs" value={d.preference} onChange={(e) => setD({ ...d, preference: e.target.value })} aria-label={L["gen.preference"]}>
          <option value="fast">{L["gen.fast"]}</option>
          <option value="balanced">{L["gen.balanced"]}</option>
          <option value="best">{L["gen.best"]}</option>
        </select>
      </div>
      <EntityPick entities={entities} value={d.entityIds} onChange={(v) => setD({ ...d, entityIds: v })} L={L} />
      <button className="btn btn-primary w-full py-1 text-xs" onClick={() => onSave(d)}>💾 {L["sb.save"]}</button>
    </div>
  );
}
