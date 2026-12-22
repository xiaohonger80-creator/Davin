"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { silenceCuts, wordsToRanges, type CompositionDoc, type EditOp, type Range, type TimelineWord } from "@kvaos/shared";
import { LABEL_COLORS } from "./Timeline";
import type { Asset } from "./media";
import type { HistoryRow } from "./useEditor";

type Apply = (ops: EditOp[], summary?: string) => Promise<boolean>;
type Tr = (k: string) => string;
const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;

/* ------------------------------------------------------------------ Layers */
export function LayersPanel({ doc, selection, setSelection, apply }: { doc: CompositionDoc; selection: string[]; setSelection: (ids: string[]) => void; apply: Apply }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const tracks = [...doc.tracks].map((t, i) => ({ t, i })).reverse();
  return (
    <ul className="space-y-2 p-2 text-xs">
      {tracks.map(({ t, i }) => (
        <li key={t.id} className="rounded-lg border border-line/60">
          <div className="flex items-center gap-1 bg-surface-2 px-2 py-1">
            <span className="min-w-0 flex-1 truncate font-semibold">▣ {t.name || t.id}</span>
            <button className="px-1" title="Up" aria-label={`Move ${t.id} up`} disabled={i === doc.tracks.length - 1} onClick={() => apply([{ op: "reorder_track", trackId: t.id, toIndex: i + 1 }])}>▲</button>
            <button className="px-1" title="Down" aria-label={`Move ${t.id} down`} disabled={i === 0} onClick={() => apply([{ op: "reorder_track", trackId: t.id, toIndex: i - 1 }])}>▼</button>
            <button className={`px-1 font-bold ${t.solo ? "text-warning" : "text-muted"}`} aria-pressed={!!t.solo} title="Solo" onClick={() => apply([{ op: "track_update", trackId: t.id, patch: { solo: !t.solo } }])}>S</button>
          </div>
          <ul>
            {[...t.layers].reverse().map((l) => (
              <li key={l.id} className={`flex items-center gap-1 px-2 py-1 ${selection.includes(l.id) ? "bg-primary/25" : "hover:bg-surface-2"}`}>
                <button className={l.hidden ? "text-muted" : ""} aria-label={`${l.hidden ? "Show" : "Hide"} ${l.id}`} onClick={() => apply([{ op: "update", id: l.id, patch: { hidden: !l.hidden || null } }])}>{l.hidden ? "◌" : "◉"}</button>
                <button className={l.locked ? "text-accent" : "text-muted"} aria-label={`${l.locked ? "Unlock" : "Lock"} ${l.id}`} onClick={() => apply([{ op: "update", id: l.id, patch: { locked: !l.locked || null } }])}>{l.locked ? "🔒" : "🔓"}</button>
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: l.label ? LABEL_COLORS[l.label] : "transparent", border: "1px solid var(--kv-border)" }} />
                {renaming === l.id ? (
                  <input
                    autoFocus
                    className="input py-0.5 text-xs"
                    defaultValue={l.name}
                    aria-label="Layer name"
                    onBlur={(e) => {
                      setRenaming(null);
                      if (e.target.value !== l.name) void apply([{ op: "update", id: l.id, patch: { name: e.target.value } }]);
                    }}
                    onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                  />
                ) : (
                  <button className="min-w-0 flex-1 truncate text-left" onClick={(e) => setSelection(e.shiftKey ? [...selection, l.id] : [l.id])} onDoubleClick={() => setRenaming(l.id)} title="Double-click to rename">
                    {l.name || l.id} <span className="text-muted">· {l.type}</span>
                  </button>
                )}
                <select className="rounded bg-transparent text-muted" aria-label={`Colour label of ${l.id}`} value={l.label ?? ""} onChange={(e) => apply([{ op: "update", id: l.id, patch: { label: e.target.value || null } }])}>
                  <option value="">·</option>
                  {Object.keys(LABEL_COLORS).map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ History */
export function HistoryPanel({ projectId, tick, version, restore, undo, redo, canUndo, canRedo, t }: { projectId: string; tick: number; version: number; restore: (v: number) => Promise<boolean>; undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean; t: Tr }) {
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [naming, setNaming] = useState<number | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/projects/${projectId}/history`, { cache: "no-store" });
    if (r.ok) setRows((await r.json()).versions);
  }, [projectId]);
  useEffect(() => {
    void load();
  }, [load, tick]);
  const name = async (v: number, n: string) => {
    await fetch(`/api/projects/${projectId}/history/snapshot`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: v, name: n }) });
    setNaming(null);
    void load();
  };
  return (
    <div className="p-2 text-xs">
      <div className="mb-2 flex gap-2">
        <button className="btn px-2 py-1 text-xs" onClick={undo} disabled={!canUndo}>↶ {t("ed.undo")}</button>
        <button className="btn px-2 py-1 text-xs" onClick={redo} disabled={!canRedo}>↷ {t("ed.redo")}</button>
      </div>
      <ol className="space-y-1">
        {rows.map((r) => (
          <li key={r.version} className={`rounded-lg p-2 ${r.isHead ? "border border-accent bg-accent/10" : "bg-surface-2"} ${r.onPath ? "" : "opacity-50"}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">v{r.version} {r.snapshotName ? <span className="text-warning">★ {r.snapshotName}</span> : null}</span>
              <span className="text-muted">{r.createdBy} · {new Date(r.createdAt).toLocaleTimeString()}</span>
            </div>
            <p className="mt-0.5 break-words">{r.summary || "—"}</p>
            {naming === r.version ? (
              <form
                className="mt-1 flex gap-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  void name(r.version, String(new FormData(e.currentTarget).get("n") ?? ""));
                }}
              >
                <input name="n" autoFocus className="input py-0.5 text-xs" defaultValue={r.snapshotName ?? ""} aria-label={t("ed.snapshot")} />
                <button className="btn px-2 py-0.5 text-xs">✓</button>
              </form>
            ) : (
              <div className="mt-1 flex gap-2">
                {r.version !== version ? <button className="text-accent underline" onClick={() => restore(r.version)}>{t("ed.restore")}</button> : null}
                <button className="text-muted underline" onClick={() => setNaming(r.version)}>★ {t("ed.snapshot")}</button>
              </div>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ------------------------------------------------------------------ Transcript */
type Transcript = { version: number; words: TimelineWord[]; silences: Range[]; sources: Array<{ itemId: string; source: string }> };

export function TranscriptPanel({ projectId, doc, version, playheadSec, onSeek, apply, t }: { projectId: string; doc: CompositionDoc; version: number; playheadSec: number; onSeek: (s: number) => void; apply: Apply; t: Tr }) {
  const [data, setData] = useState<Transcript | null>(null);
  const [loading, setLoading] = useState(false);
  const [minSec, setMinSec] = useState(0.7);
  const [sel, setSel] = useState<{ a: number; b: number } | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    const r = await fetch(`/api/projects/${projectId}/transcript?minSec=${minSec}`, { cache: "no-store" });
    if (r.ok) setData(await r.json());
    setLoading(false);
  }, [projectId, minSec]);
  useEffect(() => {
    const h = setTimeout(load, 300);
    return () => clearTimeout(h);
  }, [load, version]);

  const words = data?.words ?? [];
  const sentences = useMemo(() => {
    const m = new Map<number, TimelineWord[]>();
    for (const w of words) m.set(w.sentence, [...(m.get(w.sentence) ?? []), w]);
    return [...m.values()];
  }, [words]);
  const selected = sel ? words.slice(Math.min(sel.a, sel.b), Math.max(sel.a, sel.b) + 1) : [];
  const cut = async (ws: Array<{ startSec: number; endSec: number }>, summary: string) => {
    const ranges = wordsToRanges(ws, doc.fps);
    if (!ranges.length) return;
    setSel(null);
    await apply([{ op: "ripple_delete", ranges }], summary);
  };
  const fillers = words.filter((w) => w.filler || w.repeat);
  // Highlight the word under the playhead directly in the DOM (no re-render of every word on each frame).
  const box = useRef<HTMLDivElement>(null);
  const active = words.findIndex((w) => playheadSec >= w.startSec && playheadSec < w.endSec);
  useEffect(() => {
    const el = box.current?.querySelector(`[data-i="${active}"]`);
    el?.classList.add("kv-now");
    return () => el?.classList.remove("kv-now");
  }, [active, words]);
  const cuts = data ? silenceCuts(data.silences, minSec, doc.fps) : [];

  return (
    <div className="flex h-full min-h-0 flex-col text-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-2 text-xs">
        <button className="btn px-2 py-1 text-xs" disabled={!cuts.length} onClick={() => apply([{ op: "ripple_delete", ranges: cuts }], `Remove ${cuts.length} silences over ${minSec} s`)}>
          ✂ {t("ed.removeSilences")} ({cuts.length})
        </button>
        <label className="flex items-center gap-1 text-muted">
          {t("ed.silenceOver")}
          <input type="number" min={0.2} max={5} step={0.1} value={minSec} onChange={(e) => setMinSec(Number(e.target.value) || 0.7)} className="input w-16 py-0.5 text-xs" /> s
        </label>
        <button className="btn px-2 py-1 text-xs" disabled={!fillers.length} onClick={() => cut(fillers, `Remove ${fillers.length} fillers / repeated words`)}>
          ✂ {t("ed.removeFillers")} ({fillers.length})
        </button>
        {selected.length ? <button className="btn btn-primary px-2 py-1 text-xs" onClick={() => cut(selected, `Delete "${selected.map((w) => w.text).join(" ").slice(0, 40)}"`)}>✂ {t("ed.delete")} ({selected.length})</button> : null}
        {loading ? <span className="text-muted">…</span> : null}
      </div>
      <div
        ref={box}
        className="min-h-0 flex-1 space-y-2 overflow-auto p-3 leading-8 [&_.kv-now]:bg-accent/40"
        tabIndex={0}
        onKeyDown={(e) => {
          if ((e.key === "Delete" || e.key === "Backspace") && selected.length) {
            e.preventDefault();
            e.stopPropagation();
            void cut(selected, `Delete "${selected.map((w) => w.text).join(" ").slice(0, 40)}"`);
          }
        }}
      >
        {!words.length && !loading ? <p className="text-muted">— (voice clips made with voice_generate or video with a stored transcript)</p> : null}
        <Words sentences={sentences} sel={sel} setSel={setSel} onSeek={onSeek} />
        {data?.sources.some((s) => s.source === "estimate") ? <p className="text-xs text-muted">* Word times estimated from the narration text and pauses.</p> : null}
      </div>
    </div>
  );
}

const Words = memo(function Words({ sentences, sel, setSel, onSeek }: { sentences: TimelineWord[][]; sel: { a: number; b: number } | null; setSel: (s: { a: number; b: number }) => void; onSeek: (s: number) => void }) {
  return (
    <>
      {sentences.map((s) => (
        <p key={s[0]!.i}>
          <button className="mr-1 text-[10px] text-muted underline" title="Select sentence" onClick={() => setSel({ a: s[0]!.i, b: s[s.length - 1]!.i })}>{fmt(s[0]!.startSec)}</button>
          {s.map((w) => {
            const inSel = sel && w.i >= Math.min(sel.a, sel.b) && w.i <= Math.max(sel.a, sel.b);
            return (
              <span
                key={w.i}
                data-i={w.i}
                role="button"
                tabIndex={-1}
                className={`cursor-pointer rounded px-0.5 ${inSel ? "bg-primary/50" : w.filler ? "bg-warning/25 line-through decoration-warning/60" : w.repeat ? "bg-danger/20" : "hover:bg-surface-2"}`}
                title={`${w.startSec.toFixed(2)}–${w.endSec.toFixed(2)} s${w.filler ? " · filler" : ""}${w.repeat ? " · repeated take" : ""}`}
                onClick={(e) => {
                  if (e.shiftKey && sel) setSel({ a: sel.a, b: w.i });
                  else {
                    setSel({ a: w.i, b: w.i });
                    onSeek(w.startSec);
                  }
                }}
              >
                {w.text}{" "}
              </span>
            );
          })}
        </p>
      ))}
    </>
  );
});

/* ------------------------------------------------------------------ Audio */
export function AudioPanel({ projectId, doc, selection, assets, apply, onAssets, t }: { projectId: string; doc: CompositionDoc; selection: string[]; assets: Asset[]; apply: Apply; onAssets: () => void; t: Tr }) {
  const [meter, setMeter] = useState<{ integratedLufs: number; truePeakDb: number; targetLufs: number; version: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const target = doc.loudnessLufs ?? -14;
  const measure = async () => {
    setBusy("measure");
    setErr(null);
    const r = await fetch(`/api/projects/${projectId}/loudness`, { method: "POST" });
    const j = await r.json();
    setBusy(null);
    if (!r.ok) return setErr(j.error);
    setMeter(j);
  };
  const sel = selection[0];
  const selSrc = sel ? [...doc.audio.flatMap((a) => a.clips), ...doc.tracks.flatMap((x) => x.layers)].find((c) => c.id === sel)?.src : undefined;
  const selAsset = selSrc ? assets.find((a) => `asset:${a.path}` === selSrc) : undefined;
  const denoise = async (strength: string) => {
    if (!selAsset || !sel) return;
    setBusy("denoise");
    setErr(null);
    const r = await fetch(`/api/projects/${projectId}/assets/${selAsset.id}/denoise`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ strength }) });
    const j = await r.json();
    setBusy(null);
    if (!r.ok) return setErr(j.error);
    onAssets();
    await apply([{ op: "replace_clip", id: sel, src: `asset:${j.asset.path}` }], `Reduce noise (${strength}) on ${sel}`);
  };
  const pct = (v: number) => `${Math.max(0, Math.min(100, ((v + 40) / 40) * 100))}%`;
  return (
    <div className="space-y-3 p-3 text-xs">
      <section className="space-y-1">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">LUFS</h3>
          <button className="btn px-2 py-1 text-xs" onClick={measure} disabled={busy !== null}>{busy === "measure" ? "…" : t("ed.measure")}</button>
        </div>
        <div className="relative h-4 overflow-hidden rounded bg-bg" aria-label="Loudness meter">
          {meter ? <div className={`h-full ${Math.abs(meter.integratedLufs - meter.targetLufs) <= 1 ? "bg-success" : "bg-warning"}`} style={{ width: pct(meter.integratedLufs) }} /> : null}
          <div className="absolute top-0 h-full w-0.5 bg-white" style={{ left: pct(target) }} title={`Target ${target} LUFS`} />
        </div>
        <p className="text-muted">
          {meter ? `${meter.integratedLufs.toFixed(1)} LUFS · TP ${meter.truePeakDb.toFixed(1)} dB (v${meter.version})` : "—"} · target{" "}
          <select className="rounded bg-surface-2" value={target} onChange={(e) => apply([{ op: "normalize_loudness", targetLufs: Number(e.target.value) }])} aria-label="Loudness target">
            {[-23, -16, -14, -12].map((v) => <option key={v} value={v}>{v}</option>)}
          </select>{" "}
          LUFS (the render normalises to it)
        </p>
      </section>
      <section className="space-y-2">
        {doc.audio.map((a) => (
          <div key={a.id} className="space-y-1 rounded-lg bg-surface-2 p-2">
            <div className="flex items-center gap-2">
              <span className="flex-1 font-semibold">♪ {a.name || a.id} <span className="text-muted">({a.kind})</span></span>
              <button className={`font-bold ${a.muted ? "text-danger" : "text-muted"}`} aria-pressed={!!a.muted} onClick={() => apply([{ op: "track_update", trackId: a.id, patch: { muted: !a.muted } }])}>M</button>
              <button className={`font-bold ${a.solo ? "text-warning" : "text-muted"}`} aria-pressed={!!a.solo} onClick={() => apply([{ op: "track_update", trackId: a.id, patch: { solo: !a.solo } }])}>S</button>
            </div>
            <label className="flex items-center gap-2">
              <span className="w-12 text-muted">{(a.gainDb ?? 0).toFixed(0)} dB</span>
              <input type="range" min={-30} max={12} step={1} defaultValue={a.gainDb ?? 0} key={`${a.id}:${a.gainDb ?? 0}`} className="flex-1" aria-label={`${a.id} volume`} onPointerUp={(e) => apply([{ op: "track_update", trackId: a.id, patch: { gainDb: Number((e.target as HTMLInputElement).value) } }])} onKeyUp={(e) => apply([{ op: "track_update", trackId: a.id, patch: { gainDb: Number((e.target as HTMLInputElement).value) } }])} />
            </label>
            {a.kind === "music" || a.kind === "sfx" ? (
              <label className="flex items-center gap-2 text-muted">
                Duck under
                <select className="rounded bg-bg" value={a.duckUnder ?? ""} onChange={(e) => (e.target.value ? apply([{ op: "duck_music", trackId: a.id, underTrackId: e.target.value, db: a.duckDb ?? -12 }]) : apply([{ op: "track_update", trackId: a.id, patch: { duckUnder: null, duckDb: null } }]))}>
                  <option value="">—</option>
                  {doc.audio.filter((x) => x.id !== a.id).map((x) => <option key={x.id} value={x.id}>{x.name || x.id}</option>)}
                </select>
                {a.duckUnder ? `${a.duckDb ?? -12} dB` : null}
              </label>
            ) : null}
          </div>
        ))}
      </section>
      <section className="space-y-1">
        <h3 className="font-semibold">{t("ed.denoise")}</h3>
        {selAsset && selAsset.kind !== "image" ? (
          <div className="flex gap-1">
            {["light", "medium", "strong"].map((s) => <button key={s} className="btn px-2 py-1 text-xs" disabled={busy !== null} onClick={() => denoise(s)}>{busy === "denoise" ? "…" : s}</button>)}
          </div>
        ) : (
          <p className="text-muted">{t("ed.noSelection")}</p>
        )}
      </section>
      {err ? <p role="alert" className="text-danger">{err}</p> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ Comments */
export type Comment = { id: string; atSec: number; frame: number; author: string; text: string; resolved: boolean; createdAt: string };

export function CommentsPanel({ comments, fps, playheadSec, onSeek, reload, projectId, t }: { comments: Comment[]; fps: number; playheadSec: number; onSeek: (s: number) => void; reload: () => void; projectId: string; t: Tr }) {
  const [text, setText] = useState("");
  const frame = Math.round(playheadSec * fps);
  const add = async () => {
    if (!text.trim()) return;
    await fetch(`/api/projects/${projectId}/comments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ frame, fps, text }) });
    setText("");
    reload();
  };
  return (
    <div className="flex h-full min-h-0 flex-col text-xs">
      <form
        className="flex gap-1 border-b border-line p-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input className="input py-1 text-xs" placeholder={`${t("ed.addComment")} (${fmt(playheadSec)} · f${frame})`} value={text} onChange={(e) => setText(e.target.value)} aria-label={t("ed.addComment")} />
        <button className="btn px-2 py-1 text-xs" disabled={!text.trim()}>＋</button>
      </form>
      <ul className="min-h-0 flex-1 space-y-1 overflow-auto p-2">
        {comments.map((c) => (
          <li key={c.id} className={`rounded-lg bg-surface-2 p-2 ${c.resolved ? "opacity-60" : ""}`}>
            <div className="flex items-center justify-between gap-2">
              <button className="text-accent underline" onClick={() => onSeek(c.frame / fps)}>{fmt(c.frame / fps)} · f{c.frame}</button>
              <span className="text-muted">{c.author}</span>
            </div>
            <p className="mt-1 whitespace-pre-wrap break-words">{c.text}</p>
            <div className="mt-1 flex gap-3">
              <label className="flex items-center gap-1 text-muted">
                <input type="checkbox" checked={c.resolved} onChange={async (e) => { await fetch(`/api/projects/${projectId}/comments/${c.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ resolved: e.target.checked }) }); reload(); }} /> ✓
              </label>
              <button className="text-muted hover:text-danger" onClick={async () => { await fetch(`/api/projects/${projectId}/comments/${c.id}`, { method: "DELETE" }); reload(); }}>{t("ed.delete")}</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ Shortcuts */
export const SHORTCUTS: Array<[string, string]> = [
  ["Space", "Play / pause"],
  ["J / K / L", "Back 1 s · pause · play (L again = faster)"],
  ["← / →", "1 frame (Shift: 1 s)"],
  ["I / O", "Set in / out (Delete then removes the range)"],
  ["S", "Split selected clips (or all) at the playhead"],
  ["Delete", "Delete selection (ripple when Ripple is on)"],
  ["Ctrl/⌘ D", "Duplicate selection"],
  ["Ctrl/⌘ Z · Shift Ctrl/⌘ Z", "Undo · redo"],
  ["M", "Add a marker at the playhead"],
  ["Ctrl/⌘ wheel · + / −", "Zoom the timeline"],
  ["Esc", "Clear selection and in/out"],
  ["?", "This help"],
];

export function ShortcutsDialog({ onClose, t }: { onClose: () => void; t: Tr }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" role="dialog" aria-modal="true" aria-label={t("ed.shortcuts")} onClick={onClose}>
      <div className="card w-[min(520px,92vw)] p-4" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-3 text-lg font-bold">⌨ {t("ed.shortcuts")}</h2>
        <table className="w-full text-sm">
          <tbody>
            {SHORTCUTS.map(([k, v]) => (
              <tr key={k} className="border-b border-line/50">
                <td className="py-1 pr-3 font-mono text-accent">{k}</td>
                <td className="py-1">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <button className="btn mt-3 w-full" onClick={onClose} autoFocus>OK</button>
      </div>
    </div>
  );
}
