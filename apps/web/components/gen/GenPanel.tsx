"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import type { CompositionDoc, EditOp } from "@kvaos/shared";
import { api, EstimateBox, PresetPicker, waitTask, type Dict, type Estimate, type Guard } from "./common";

type Asset = { id: string; path: string; kind: string; originalName: string; provenance?: unknown };
type Prov = { model?: string; prompt?: string; userPrompt?: string; seed?: number; costCredits?: number; cameraPreset?: string; vfxPreset?: string; jobId?: string; mode?: string; aspect?: string; durationSec?: number; inputs?: { image?: string } };
type Req = { kind: "image" | "video" | "upscale"; mode: string; prompt: string; aspect?: string; durationSec?: number; image?: string; seed?: number };

const aspectOf = (doc: CompositionDoc) => {
  const r = doc.width / doc.height;
  return r > 1.5 ? "16:9" : r < 0.65 ? "9:16" : r < 0.9 ? "4:5" : "1:1";
};

/**
 * Studio "AI" tab. With an AI clip selected: its provenance and "Regenerate with changes".
 * With a photo selected: animate (image → video) or upscale. Nothing selected: make a new image/video at the playhead.
 * Every paid run shows the estimate first; the click on Approve is the user's approval.
 */
export function GenPanel({ projectId, doc, selection, assets, playheadSec, apply, onAssets, L, locale }: { projectId: string; doc: CompositionDoc; selection: string[]; assets: Asset[]; playheadSec: number; apply: (ops: EditOp[], summary?: string) => Promise<boolean>; onAssets: () => void; L: Dict; locale: "km" | "en" }) {
  const layer = useMemo(() => {
    if (selection.length !== 1) return null;
    for (const t of doc.tracks) for (const l of t.layers) if (l.id === selection[0]) return l as { id: string; type: string; src?: string; startSec: number; durationSec: number; name?: string };
    return null;
  }, [doc, selection]);
  const asset = layer?.src?.startsWith("asset:") ? assets.find((a) => `asset:${a.path}` === layer.src) : undefined;
  const prov = (asset?.provenance ?? null) as Prov | null;

  const [prompt, setPrompt] = useState("");
  const [kind, setKind] = useState<"image" | "video">("video");
  const [duration, setDuration] = useState(4);
  const [camera, setCamera] = useState<string | null>("slow_push_in");
  const [vfx, setVfx] = useState<string | null>(null);
  const [pref, setPref] = useState<"fast" | "balanced" | "best">("balanced");
  const [est, setEst] = useState<{ e: Estimate; guard: Guard; body: Record<string, unknown>; replace?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [key, setKey] = useState("");

  // Reset the form when the selection changes.
  const selKey = `${layer?.id}:${asset?.id}`;
  if (selKey !== key) {
    setKey(selKey);
    setEst(null);
    setMsg(null);
    if (prov) {
      setPrompt(prov.userPrompt ?? prov.prompt ?? "");
      setCamera(prov.cameraPreset ?? null);
      setVfx(prov.vfxPreset ?? null);
      if (prov.durationSec) setDuration(prov.durationSec);
    } else setPrompt("");
  }

  const estimate = async (request: Req, extra: Record<string, unknown> = {}, replace?: string) => {
    setMsg(null);
    setEst(null);
    const body = { request, preference: pref, cameraPreset: request.kind === "video" ? (camera ?? undefined) : undefined, vfxPreset: request.kind === "video" ? (vfx ?? undefined) : undefined, ...extra };
    try {
      const r = await api<{ estimate: Estimate; guard: Guard }>(`/api/projects/${projectId}/generate`, { method: "POST", json: body });
      setEst({ e: r.estimate, guard: r.guard, body, replace });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  const run = async () => {
    if (!est) return;
    setBusy(true);
    try {
      const place = est.replace ? undefined : { atSec: Math.round(playheadSec * doc.fps) / doc.fps };
      const { taskId } = await api<{ taskId: string }>(`/api/projects/${projectId}/generate`, { method: "POST", json: { ...est.body, approvedCredits: est.e.maxCredits, place } });
      const task = await waitTask(projectId, taskId);
      const r = task.result as { ok: boolean; reason?: string; asset?: { path: string; durationSec?: number; kind: string }; costCredits?: number; model?: { name: string } } | undefined;
      if (task.state === "failed" || !r?.ok) throw new Error(task.error ?? r?.reason ?? "Generation failed");
      if (est.replace && r.asset) await apply([{ op: "replace_clip", id: est.replace, src: `asset:${r.asset.path}`, durationSec: r.asset.kind === "video" ? r.asset.durationSec : undefined } as EditOp], "AI: regenerate");
      onAssets();
      setEst(null);
      setMsg({ ok: true, text: `✅ ${r.model?.name} · ${r.costCredits} ${L["gen.credits"]}` });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const aspect = aspectOf(doc);
  const Pref = (
    <select className="input text-xs" value={pref} onChange={(e) => setPref(e.target.value as typeof pref)} aria-label={L["gen.preference"]}>
      <option value="fast">{L["gen.fast"]}</option>
      <option value="balanced">{L["gen.balanced"]}</option>
      <option value="best">{L["gen.best"]}</option>
    </select>
  );

  return (
    <div className="space-y-3 p-3 text-sm">
      <Link href={`/app/p/${projectId}/storyboard`} className="btn block px-2 py-1 text-center text-xs">🎞️ {L["sb.title"]}</Link>
      <Link href={`/app/p/${projectId}/variants`} className="btn block px-2 py-1 text-center text-xs">🗂️ {L["var.title"] ?? "Variants"}</Link>

      {prov?.model ? (
        <section className="space-y-1 rounded-lg bg-surface-2 p-2 text-xs">
          <h3 className="font-semibold">🧾 {L["gen.provenance"]}</h3>
          <div>{L["gen.model"]}: <b>{prov.model}</b> · seed {prov.seed ?? "—"} · {L["gen.cost"]}: {prov.costCredits ?? 0} {L["gen.credits"]}</div>
          <div className="max-h-20 overflow-auto text-muted">{prov.prompt}</div>
        </section>
      ) : null}

      {asset && (asset.kind === "image" || prov) ? (
        <section className="space-y-2">
          <textarea className="input w-full text-xs" rows={3} placeholder={L["gen.prompt"]} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          {asset.kind === "video" || (!prov && asset.kind === "image") ? (
            <div className="grid grid-cols-2 gap-2">
              <PresetPicker kind="camera" value={camera} onChange={setCamera} locale={locale} L={L} />
              <PresetPicker kind="vfx" value={vfx} onChange={setVfx} locale={locale} L={L} />
              <label className="flex items-center gap-1 text-xs">⏱ <input type="number" min={1} max={8} className="input w-14 text-xs" value={duration} onChange={(e) => setDuration(Number(e.target.value))} />s</label>
              {Pref}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-1">
            {prov ? (
              <button
                className="btn px-2 py-1 text-xs"
                disabled={prompt.trim().length < 3}
                onClick={() => {
                  const isVid = asset.kind === "video";
                  void estimate(
                    { kind: isVid ? "video" : "image", mode: prov.mode ?? (isVid ? "t2v" : "t2i"), prompt, aspect: prov.aspect ?? aspect, durationSec: isVid ? duration : undefined, image: prov.inputs?.image },
                    { regenerateOf: asset.id },
                    layer!.id,
                  );
                }}
              >
                ↻ {L["gen.regenerate"]}
              </button>
            ) : null}
            {asset.kind === "image" ? (
              <>
                <button className="btn px-2 py-1 text-xs" disabled={prompt.trim().length < 3} onClick={() => void estimate({ kind: "video", mode: "i2v", prompt, aspect, durationSec: duration, image: `asset:${asset.path}` })}>
                  ▶ {L["sb.animate"]}
                </button>
                <button className="btn px-2 py-1 text-xs" onClick={() => void estimate({ kind: "upscale", mode: "upscale", prompt: "upscale", image: `asset:${asset.path}` }, {}, layer!.id)}>🔍 4×</button>
              </>
            ) : null}
          </div>
        </section>
      ) : !layer ? (
        <section className="space-y-2">
          <div className="flex gap-1" role="radiogroup">
            {(["video", "image"] as const).map((k) => (
              <button key={k} role="radio" aria-checked={kind === k} className={`btn flex-1 px-2 py-1 text-xs ${kind === k ? "btn-primary" : ""}`} onClick={() => setKind(k)}>
                {k === "video" ? "🎬 Video" : "🖼️ Image"}
              </button>
            ))}
          </div>
          <textarea className="input w-full text-xs" rows={3} placeholder={L["gen.prompt"]} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            {kind === "video" ? (
              <>
                <PresetPicker kind="camera" value={camera} onChange={setCamera} locale={locale} L={L} />
                <PresetPicker kind="vfx" value={vfx} onChange={setVfx} locale={locale} L={L} />
                <label className="flex items-center gap-1 text-xs">⏱ <input type="number" min={1} max={8} className="input w-14 text-xs" value={duration} onChange={(e) => setDuration(Number(e.target.value))} />s</label>
              </>
            ) : null}
            {Pref}
          </div>
          <button className="btn w-full px-2 py-1 text-xs" disabled={prompt.trim().length < 3} onClick={() => void estimate({ kind, mode: kind === "video" ? "t2v" : "t2i", prompt, aspect, durationSec: kind === "video" ? duration : undefined })}>
            🧮 {L["gen.estimate"]} · {aspect} @ {playheadSec.toFixed(1)}s
          </button>
          <p className="text-[11px] text-muted">{L["gen.noKhmerText"]}</p>
        </section>
      ) : null}

      {est ? <EstimateBox e={est.e} guard={est.guard} L={L} onApprove={run} busy={busy} /> : null}
      {msg ? <div role={msg.ok ? "status" : "alert"} className={`rounded p-2 text-xs ${msg.ok ? "bg-success/10 text-success" : "bg-danger/10 text-danger"}`}>{msg.text}</div> : null}
    </div>
  );
}
