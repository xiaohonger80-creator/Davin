"use client";

import dynamic from "next/dynamic";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Player, type PlayerRef } from "@remotion/player";
import { Main } from "@kvaos/engine";
import { durationFrames, orderCompositionKeys, UPLOAD_ACCEPT_ATTR, validateComposition, type CompositionDoc, type EditOp } from "@kvaos/shared";
import type { MessageKey } from "@kvaos/ui";
import { DavinChat } from "./DavinChat";
import { useEditor } from "./studio/useEditor";
import { Timeline } from "./studio/Timeline";
import { Inspector } from "./studio/Inspector";
import { AudioPanel, CommentsPanel, HistoryPanel, LayersPanel, ShortcutsDialog, TranscriptPanel, type Comment } from "./studio/Panels";
import { CodeTab } from "./studio/CodeTab";
import { useMediaCache, type Asset, type AssetMeta } from "./studio/media";
import { GenPanel } from "./gen/GenPanel";

const Editor = dynamic(() => import("@monaco-editor/react"), { ssr: false, loading: () => <div className="skeleton h-full w-full" /> });

type T = Record<MessageKey, string>;
// Panels re-render only when their own props change (not on every playhead frame).
const DavinChatM = memo(DavinChat);
const InspectorM = memo(Inspector);
const LayersPanelM = memo(LayersPanel);
const AudioPanelM = memo(AudioPanel);
const HistoryPanelM = memo(HistoryPanel);
const CodeTabM = memo(CodeTab);
type Render = { id: string; tier: string; status: string; stage: string | null; progress: number; etaSec?: number | null; error: string | null; seconds: number | null; createdAt: string; probe: { durationSec: number; video?: { width: number; height: number; fps: number }; audio?: { codec: string }; loudness?: { after?: { integratedLufs: number } } } | null };
type CodeIssue = { line: number; column: number; message: string };
type Layout = { left: number; right: number; bottom: number; pxPerSec: number };
const DEFAULT_LAYOUT: Layout = { left: 340, right: 360, bottom: 260, pxPerSec: 40 };
const RIGHT_TABS = ["inspector", "ai", "layers", "code", "audio", "transcript", "history", "comments", "json"] as const;
type RightTab = (typeof RIGHT_TABS)[number];

/** Drag handle for resizable panels. */
function Handle({ dir, onDrag, label }: { dir: "x" | "y"; onDrag: (delta: number) => void; label: string }) {
  const last = useRef<number | null>(null);
  return (
    <div
      role="separator"
      aria-orientation={dir === "x" ? "vertical" : "horizontal"}
      aria-label={label}
      tabIndex={0}
      className={`shrink-0 bg-line/40 hover:bg-accent/60 ${dir === "x" ? "w-1.5 cursor-col-resize" : "h-1.5 cursor-row-resize"}`}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        last.current = dir === "x" ? e.clientX : e.clientY;
      }}
      onPointerMove={(e) => {
        if (last.current === null) return;
        const v = dir === "x" ? e.clientX : e.clientY;
        onDrag(v - last.current);
        last.current = v;
      }}
      onPointerUp={() => (last.current = null)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        if (e.key === (dir === "x" ? "ArrowLeft" : "ArrowUp")) onDrag(-step);
        if (e.key === (dir === "x" ? "ArrowRight" : "ArrowDown")) onDrag(step);
      }}
    />
  );
}

export function Studio({ projectId, title, initialDoc, initialVersion, canRender, t, locale = "km" }: { projectId: string; title: string; initialDoc: CompositionDoc; initialVersion: number; canRender: boolean; t: T; locale?: "km" | "en" }) {
  const ed = useEditor(projectId, initialDoc, initialVersion);
  const { doc } = ed;
  const tr = useCallback((k: string) => (t as Record<string, string>)[k] ?? k, [t]);

  /* ------------------------------------------------------------ layout (saved per user) */
  const [layout, setLayout] = useState<Layout>(DEFAULT_LAYOUT);
  const layoutLoaded = useRef(false);
  useEffect(() => {
    void fetch("/api/prefs?key=studio.layout").then(async (r) => {
      if (r.ok) {
        const v = (await r.json()).value as Partial<Layout> | null;
        if (v) setLayout((l) => ({ ...l, ...v }));
      }
      layoutLoaded.current = true;
    });
  }, []);
  useEffect(() => {
    if (!layoutLoaded.current) return;
    const h = setTimeout(() => void fetch("/api/prefs?key=studio.layout", { method: "PUT", body: JSON.stringify(layout) }), 600);
    return () => clearTimeout(h);
  }, [layout]);
  // On narrow screens the side panels give way so the Player keeps at least 320 px.
  const root = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState(1600);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAvail(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const fit = Math.min(1, Math.max(0, avail - 332) / (layout.left + layout.right));
  const leftW = Math.max(200, Math.round(layout.left * fit));
  const rightW = Math.max(220, Math.round(layout.right * fit));
  const resize = (k: "left" | "right" | "bottom", d: number) =>
    setLayout((l) => ({ ...l, [k]: Math.round(Math.min(k === "bottom" ? 640 : 720, Math.max(k === "bottom" ? 120 : 220, l[k] + d))) }));

  /* ------------------------------------------------------------ data */
  const [compiled, setCompiled] = useState<Record<string, string>>({});
  const [codeErrors, setCodeErrors] = useState<Record<string, CodeIssue[]>>({});
  const [assets, setAssets] = useState<Asset[]>([]);
  const [pendingAttachment, setPendingAttachment] = useState<Asset | null>(null);
  const consumePendingAttachment = useCallback(() => setPendingAttachment(null), []);
  const [renders, setRenders] = useState<Render[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const assetBaseUrl = `/api/files/${projectId}`;

  // Files that fail to compile keep their last working version in the Player.
  const loadCompiled = useCallback(async () => {
    const r = await fetch(`/api/projects/${projectId}/compiled`, { cache: "no-store" });
    if (!r.ok) return;
    const j = await r.json();
    setCompiled((prev) => ({ ...prev, ...(j.compiled ?? {}) }));
    setCodeErrors(j.errors ?? {});
  }, [projectId]);
  const loadAssets = useCallback(async () => {
    const r = await fetch(`/api/projects/${projectId}/assets`, { cache: "no-store" });
    if (r.ok) setAssets((await r.json()).assets);
  }, [projectId]);
  const loadRenders = useCallback(async () => {
    const r = await fetch(`/api/projects/${projectId}/renders`, { cache: "no-store" });
    if (r.ok) setRenders((await r.json()).renders);
  }, [projectId]);
  const loadComments = useCallback(async () => {
    const r = await fetch(`/api/projects/${projectId}/comments`, { cache: "no-store" });
    if (r.ok) setComments((await r.json()).comments);
  }, [projectId]);
  useEffect(() => {
    void loadCompiled();
    void loadAssets();
    void loadRenders();
    void loadComments();
  }, [loadCompiled, loadAssets, loadRenders, loadComments]);

  const onMeta = useCallback((id: string, meta: AssetMeta) => setAssets((list) => list.map((a) => (a.id === id ? { ...a, meta } : a))), []);
  const media = useMediaCache(projectId, assets, onMeta);

  // Ask for proxies of big videos used in the composition (the Player uses them for smooth scrubbing).
  const proxyAsked = useRef(new Set<string>());
  useEffect(() => {
    const used = new Set(doc.tracks.flatMap((x) => x.layers.map((l) => l.src)));
    for (const a of assets)
      if (a.kind === "video" && !a.meta.proxy && used.has(`asset:${a.path}`) && !proxyAsked.current.has(a.id)) {
        proxyAsked.current.add(a.id);
        void fetch(`/api/projects/${projectId}/assets/${a.id}/proxy`, { method: "POST" }).then(async (r) => r.ok && onMeta(a.id, (await r.json()).meta));
      }
  }, [assets, doc.tracks, projectId, onMeta]);

  /* ------------------------------------------------------------ player */
  const player = useRef<PlayerRef>(null);
  const [frame, setFrame] = useState(0);
  const [rate, setRate] = useState(1);
  const playheadSec = frame / doc.fps;
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    const onF = (e: { detail: { frame: number } }) => setFrame(e.detail.frame);
    p.addEventListener("frameupdate", onF);
    p.addEventListener("seeked", onF);
    return () => {
      p.removeEventListener("frameupdate", onF);
      p.removeEventListener("seeked", onF);
    };
  }, []);
  const totalFrames = durationFrames(doc.durationSec, doc.fps);
  // Seeks are coalesced to one per animation frame, so scrubbing never queues up work.
  const pendingSeek = useRef<number | null>(null);
  const seek = useCallback(
    (sec: number) => {
      const f = Math.max(0, Math.min(totalFrames - 1, Math.round(sec * doc.fps)));
      setFrame(f);
      if (pendingSeek.current === null)
        requestAnimationFrame(() => {
          const target = pendingSeek.current;
          pendingSeek.current = null;
          if (target !== null) player.current?.seekTo(target);
        });
      pendingSeek.current = f;
    },
    [doc.fps, totalFrames],
  );

  const previewDoc = useMemo(() => {
    const proxies = new Map(assets.filter((a) => a.meta.proxy && a.meta.proxy !== a.path).map((a) => [`asset:${a.path}`, `asset:${a.meta.proxy}`]));
    if (!proxies.size) return doc;
    return { ...doc, tracks: doc.tracks.map((x) => ({ ...x, layers: x.layers.map((l) => (l.src && proxies.has(l.src) ? { ...l, src: proxies.get(l.src) } : l)) })) };
  }, [doc, assets]);
  const inputProps = useMemo(() => ({ doc: previewDoc, assetBaseUrl, compiledLayers: compiled }), [previewDoc, assetBaseUrl, compiled]);

  /* ------------------------------------------------------------ editing */
  const [selection, setSelection] = useState<string[]>([]);
  const [ripple, setRipple] = useState(true);
  const [snapOn, setSnapOn] = useState(true);
  const [inOut, setInOut] = useState<{ in?: number; out?: number }>({});
  const [rightTab, setRightTab] = useState<RightTab>("inspector");
  const [leftTab, setLeftTab] = useState<"davin" | "assets" | "renders">("davin");
  const [help, setHelp] = useState(false);
  const apply = ed.apply;

  // Drop selections of items that no longer exist.
  useEffect(() => {
    const ids = new Set([...doc.tracks.flatMap((x) => x.layers.map((l) => l.id)), ...doc.audio.flatMap((a) => a.clips.map((c) => c.id ?? ""))]);
    setSelection((s) => (s.every((i) => ids.has(i)) ? s : s.filter((i) => ids.has(i))));
  }, [doc]);

  const split = () => apply([{ op: "split", atSec: playheadSec, ids: selection.length ? selection : undefined }]);
  const del = () => {
    if (inOut.in !== undefined && inOut.out !== undefined && inOut.out > inOut.in) {
      void apply([{ op: "ripple_delete", ranges: [{ startSec: inOut.in, endSec: inOut.out }] }]);
      setInOut({});
    } else if (selection.length) void apply([ripple ? { op: "ripple_delete", ids: selection } : { op: "delete", ids: selection }]);
  };

  const addAsset = (a: Asset) => {
    const base = a.path.split("/").pop()!.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 24) || "clip";
    const id = `${base}_${Date.now().toString(36).slice(-4)}`;
    const len = a.meta.durationSec ?? 5;
    const start = Math.round(playheadSec * doc.fps) / doc.fps;
    const ops: EditOp[] = [];
    if (a.kind === "audio") {
      const kind = a.meta.tts ? "voice" : "music";
      let trackId = doc.audio.find((x) => x.kind === kind)?.id;
      if (!trackId) {
        trackId = doc.audio.some((x) => x.id === kind) ? `${kind}_2` : kind;
        ops.push({ op: "add_track", kind, trackId });
      }
      ops.push({ op: "insert", trackId, clip: { id, src: `asset:${a.path}`, startSec: start, durationSec: Math.min(len, Math.max(1 / doc.fps, doc.durationSec - start)) } });
    } else {
      const sel = doc.tracks.find((x) => x.layers.some((l) => selection.includes(l.id)));
      const track = sel ?? doc.tracks[0];
      if (!track) ops.push({ op: "add_track", kind: "visual", trackId: "main" });
      ops.push({ op: "insert", trackId: track?.id ?? "main", layer: { id, name: a.originalName.slice(0, 40), type: a.kind === "video" ? "video" : "image", src: `asset:${a.path}`, startSec: start, durationSec: a.kind === "video" ? len : 5, fit: "cover" } as never, ripple: false });
      if (start + (a.kind === "video" ? len : 5) > doc.durationSec) ops.push({ op: "set_duration", durationSec: start + (a.kind === "video" ? len : 5) });
    }
    void apply(ops, `Add ${a.originalName.slice(0, 40)}`).then((ok) => ok && setSelection([id]));
  };

  /* ------------------------------------------------------------ shortcuts */
  const keyState = useRef({ playheadSec, selection, ripple, inOut, rate });
  keyState.current = { playheadSec, selection, ripple, inOut, rate };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest?.("input, textarea, select, [contenteditable=true], .monaco-editor")) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const s = keyState.current;
      const p = player.current;
      const stepF = (n: number) => seek(s.playheadSec + n / doc.fps);
      if (mod && k === "z") {
        e.preventDefault();
        void (e.shiftKey ? ed.redo() : ed.undo());
      } else if (mod && k === "y") {
        e.preventDefault();
        void ed.redo();
      } else if (mod && k === "d") {
        e.preventDefault();
        if (s.selection.length) void apply(s.selection.map((id) => ({ op: "duplicate", id }) as EditOp));
      } else if (mod) return;
      else if (e.key === " ") {
        e.preventDefault();
        p?.toggle();
      } else if (k === "k") p?.pause();
      else if (k === "l") {
        const next = p?.isPlaying() ? Math.min(4, s.rate * 2) : 1;
        setRate(next);
        p?.play();
      } else if (k === "j") {
        p?.pause();
        setRate(1);
        seek(s.playheadSec - 1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepF(e.shiftKey ? -doc.fps : -1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepF(e.shiftKey ? doc.fps : 1);
      } else if (k === "i") setInOut((x) => ({ ...x, in: s.playheadSec }));
      else if (k === "o") setInOut((x) => ({ ...x, out: s.playheadSec }));
      else if (k === "s") void apply([{ op: "split", atSec: s.playheadSec, ids: s.selection.length ? s.selection : undefined }]);
      else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        if (s.inOut.in !== undefined && s.inOut.out !== undefined && s.inOut.out > s.inOut.in) {
          void apply([{ op: "ripple_delete", ranges: [{ startSec: s.inOut.in, endSec: s.inOut.out }] }]);
          setInOut({});
        } else if (s.selection.length) void apply([s.ripple ? { op: "ripple_delete", ids: s.selection } : { op: "delete", ids: s.selection }]);
      } else if (k === "m") void apply([{ op: "mark", atSec: s.playheadSec, label: "" }]);
      else if (e.key === "+" || e.key === "=") setLayout((l) => ({ ...l, pxPerSec: Math.min(800, l.pxPerSec * 1.25) }));
      else if (e.key === "-") setLayout((l) => ({ ...l, pxPerSec: Math.max(2, l.pxPerSec / 1.25) }));
      else if (e.key === "Escape") {
        setSelection([]);
        setInOut({});
      } else if (e.key === "?") setHelp(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [apply, ed, seek, doc.fps]);

  /* ------------------------------------------------------------ Davin */
  const versionRef = useRef(ed.version);
  versionRef.current = ed.version;
  const onDavinActivity = useCallback(async () => {
    void loadRenders();
    const r = await fetch(`/api/projects/${projectId}/composition`, { cache: "no-store" });
    if (!r.ok) return;
    const j = (await r.json()) as { version: number };
    if (j.version !== versionRef.current) {
      await ed.reload();
      void loadCompiled();
      void loadAssets();
    }
  }, [projectId, ed, loadCompiled, loadRenders, loadAssets]);
  const ctxRef = useRef({ selection, doc, inOut, version: ed.version, frame });
  ctxRef.current = { selection, doc, inOut, version: ed.version, frame };
  const davinContext = useCallback(() => {
    const { selection: sel, doc: d, inOut: io0, version: v, frame: f } = ctxRef.current;
    const items = sel.map((id) => {
      const l = d.tracks.flatMap((x) => x.layers).find((y) => y.id === id);
      return l ? `${id} (${l.type}${l.type === "text" || l.type === "caption" ? ` "${String(l.props?.text ?? "").slice(0, 30)}"` : ""})` : id;
    });
    const io = io0.in !== undefined || io0.out !== undefined ? `; in/out=${(io0.in ?? 0).toFixed(2)}–${(io0.out ?? d.durationSec).toFixed(2)} s` : "";
    return `[Studio context: composition v${v}; selected=${items.join(", ") || "none"}; playhead=${(f / d.fps).toFixed(2)} s (frame ${f})${io}. Use timeline_edit for changes.]`;
  }, []);
  const onUndoChat = useCallback(() => void ed.undo(), [ed]);

  /* ------------------------------------------------------------ JSON tab */
  const [jsonText, setJsonText] = useState("");
  const [jsonErrors, setJsonErrors] = useState<string[]>([]);
  const [jsonDirty, setJsonDirty] = useState(false);
  useEffect(() => {
    if (!jsonDirty) setJsonText(JSON.stringify(orderCompositionKeys(doc), null, 2));
  }, [doc, jsonDirty]);
  const onJson = (v: string | undefined) => {
    setJsonText(v ?? "");
    setJsonDirty(true);
    try {
      const r = validateComposition(JSON.parse(v ?? ""));
      setJsonErrors(r.ok ? [] : r.errors);
    } catch (e) {
      setJsonErrors([`${t["studio.invalid"]}: ${(e as Error).message}`]);
    }
  };
  const saveJson = async () => {
    const r = await ed.saveWhole(JSON.parse(jsonText));
    if (!r.ok) return setJsonErrors(r.errors);
    setJsonDirty(false);
    setNotice({ kind: "ok", text: `${t["studio.saved"]} · v${r.version}` });
    void loadCompiled();
  };

  /* ------------------------------------------------------------ renders & uploads */
  useEffect(() => {
    const active = renders.filter((r) => r.status === "queued" || r.status === "rendering");
    const sources = active.map((r) => {
      const es = new EventSource(`/api/renders/${r.id}/events`);
      es.onmessage = (e) => {
        const next = JSON.parse(e.data) as Render;
        setRenders((list) => list.map((x) => (x.id === next.id ? next : x)));
        if (next.status === "done" || next.status === "failed") es.close();
      };
      es.onerror = () => es.close();
      return es;
    });
    return () => sources.forEach((s) => s.close());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renders.map((r) => `${r.id}:${r.status === "queued" || r.status === "rendering"}`).join(",")]);

  const startRender = async (tier: "draft" | "social") => {
    setNotice(null);
    const r = await fetch(`/api/projects/${projectId}/renders`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tier }) });
    const j = await r.json();
    if (!r.ok) return setNotice({ kind: "error", text: j.error ?? t["state.error"] });
    setLeftTab("renders");
    await loadRenders();
  };
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    setNotice(null);
    for (const f of Array.from(files)) {
      const form = new FormData();
      form.append("file", f);
      const r = await fetch(`/api/projects/${projectId}/assets`, { method: "POST", body: form });
      if (!r.ok) setNotice({ kind: "error", text: `${f.name}: ${(await r.json()).error}` });
    }
    setUploading(false);
    if (fileRef.current) fileRef.current.value = "";
    void loadAssets();
  };

  const allCodeErrors = Object.entries(codeErrors).flatMap(([f, list]) => list.map((i) => `${f}:${i.line}:${i.column} ${i.message}`));
  const tabLabel: Record<RightTab, string> = { inspector: tr("ed.inspector"), ai: "✨ AI", layers: tr("ed.layers"), code: tr("ed.code"), audio: tr("ed.audio"), transcript: tr("ed.transcript"), history: tr("ed.history"), comments: `${tr("ed.comments")}${comments.filter((c) => !c.resolved).length ? ` (${comments.filter((c) => !c.resolved).length})` : ""}`, json: "JSON" };

  return (
    <div ref={root} className="flex h-[calc(100vh-49px)] min-h-[560px] overflow-hidden">
      {/* left: Davin / assets / renders */}
      <aside className="flex min-h-0 shrink-0 flex-col border-r border-line bg-surface" style={{ width: leftW }} aria-label="Davin">
        <div className="flex border-b border-line text-sm" role="tablist">
          {(["davin", "assets", "renders"] as const).map((k) => (
            <button key={k} role="tab" aria-selected={leftTab === k} onClick={() => setLeftTab(k)} className={`px-3 py-2 font-semibold ${leftTab === k ? "border-b-2 border-accent" : "text-muted"}`}>
              {k === "davin" ? `🤖 ${t["davin.tab"]}` : k === "assets" ? t["studio.assets"] : t["studio.renders"]}
            </button>
          ))}
        </div>
        <div className={leftTab === "davin" ? "min-h-0 flex-1" : "hidden"}>
          <DavinChatM projectId={projectId} t={t} onActivity={onDavinActivity} getContext={davinContext} headVersion={ed.version} onUndo={onUndoChat} pendingAttachment={pendingAttachment} onPendingConsumed={consumePendingAttachment} />
        </div>
        {leftTab === "assets" ? (
          <div className="flex min-h-0 flex-1 flex-col p-2">
            <label className="btn mb-2 cursor-pointer px-3 py-1 text-sm">
              {uploading ? t["state.loading"] : `⬆ ${t["studio.upload"]}`}
              <input ref={fileRef} type="file" multiple className="sr-only" accept={UPLOAD_ACCEPT_ATTR} onChange={(e) => upload(e.target.files)} disabled={uploading} />
            </label>
            <ul className="min-h-0 flex-1 space-y-2 overflow-auto text-sm">
              {assets.length === 0 ? <li className="text-muted">—</li> : null}
              {assets.map((a) => (
                <li key={a.id} className="flex items-center gap-2 rounded-lg bg-surface-2 p-2">
                  {a.thumbPath ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`${assetBaseUrl}/${a.thumbPath}`} alt="" loading="lazy" className="h-9 w-14 rounded object-cover" />
                  ) : (
                    <div className="flex h-9 w-14 items-center justify-center rounded bg-bg text-muted">{a.kind === "audio" ? "♪" : a.kind === "document" ? "📄" : "▣"}</div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs">{a.originalName}</div>
                    <div className="text-[11px] text-muted">
                      {a.kind}
                      {a.kind === "document"
                        ? `${a.meta?.pages ? ` · ${a.meta.pages}p` : ""}${a.meta?.charCount ? ` · ${a.meta.charCount.toLocaleString()} ch` : ""}`
                        : `${a.meta?.durationSec ? ` · ${a.meta.durationSec.toFixed(1)} s` : ""}${a.meta?.video ? ` · ${a.meta.video.width}×${a.meta.video.height}` : ""}${a.meta?.proxy && a.meta.proxy !== a.path ? " · proxy" : ""}`}
                    </div>
                  </div>
                  {a.kind === "document" ? (
                    <button
                      className="btn px-2 py-0.5 text-xs"
                      title="Attach to Davin"
                      aria-label={`Attach ${a.originalName} to Davin`}
                      onClick={() => {
                        setPendingAttachment(a);
                        setLeftTab("davin");
                      }}
                    >
                      🤖
                    </button>
                  ) : (
                    <button className="btn px-2 py-0.5 text-xs" title="Add at playhead" aria-label={`Add ${a.originalName} at the playhead`} onClick={() => addAsset(a)}>＋</button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {leftTab === "renders" ? (
          <ul className="min-h-0 flex-1 space-y-2 overflow-auto p-2 text-sm">
            {renders.length === 0 ? <li className="text-muted">—</li> : null}
            {renders.map((r) => (
              <li key={r.id} className="space-y-1 rounded-lg bg-surface-2 p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{r.tier}</span>
                  <span className={r.status === "failed" ? "text-danger" : r.status === "done" ? "text-success" : "text-accent"}>
                    {t[`render.${(r.status === "rendering" ? r.stage ?? "rendering" : r.status) as "done"}`] ?? r.status}
                    {r.status === "rendering" ? ` ${Math.round(r.progress * 100)}%` : ""}
                    {r.status === "rendering" && r.etaSec ? ` · ~${r.etaSec >= 90 ? `${Math.round(r.etaSec / 60)} min` : `${Math.round(r.etaSec)} s`}` : ""}
                  </span>
                </div>
                {r.status === "rendering" || r.status === "queued" ? (
                  <div className="h-1.5 overflow-hidden rounded bg-bg" role="progressbar" aria-valuenow={Math.round(r.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
                    <div className="h-full bg-gradient-to-r from-accent to-primary" style={{ width: `${Math.round(r.progress * 100)}%` }} />
                  </div>
                ) : null}
                {r.status === "done" && r.probe ? (
                  <div className="flex items-center justify-between gap-2 text-xs text-muted">
                    <span>{r.probe.video?.width}×{r.probe.video?.height} · {r.probe.video?.fps} fps · {r.probe.durationSec.toFixed(1)} s{r.probe.loudness?.after ? ` · ${r.probe.loudness.after.integratedLufs.toFixed(1)} LUFS` : ""}</span>
                    <a className="btn px-2 py-1 text-xs" href={`/api/renders/${r.id}/file?download`}>{t["studio.download"]}</a>
                  </div>
                ) : null}
                {r.status === "failed" ? <pre className="max-h-24 overflow-auto whitespace-pre-wrap text-xs text-danger">{r.error}</pre> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </aside>
      <Handle dir="x" label="Resize chat" onDrag={(d) => resize("left", d)} />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* toolbar */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-2 py-1.5 text-xs">
          <h1 className="mr-2 max-w-[18rem] truncate text-sm font-bold" title={title}>{title} <span className="font-normal text-muted">v{ed.version}</span></h1>
          <button className="btn px-2 py-1 text-xs" onClick={() => void ed.undo()} disabled={!ed.canUndo} title="Ctrl/⌘ Z">↶ {tr("ed.undo")}</button>
          <button className="btn px-2 py-1 text-xs" onClick={() => void ed.redo()} disabled={!ed.canRedo} title="Shift Ctrl/⌘ Z">↷ {tr("ed.redo")}</button>
          <span className="mx-1 h-5 w-px bg-line" />
          <button className="btn px-2 py-1 text-xs" onClick={split} title="S">✂ {tr("ed.split")}</button>
          <button className="btn px-2 py-1 text-xs" onClick={del} disabled={!selection.length && !(inOut.in !== undefined && inOut.out !== undefined)} title="Delete">🗑 {tr("ed.delete")}</button>
          <label className="flex items-center gap-1 px-1"><input type="checkbox" checked={ripple} onChange={(e) => setRipple(e.target.checked)} /> {tr("ed.ripple")}</label>
          <label className="flex items-center gap-1 px-1"><input type="checkbox" checked={snapOn} onChange={(e) => setSnapOn(e.target.checked)} /> {tr("ed.snap")}</label>
          <label className="flex items-center gap-1 px-1">{tr("ed.zoom")}<input type="range" min={2} max={400} value={Math.min(400, layout.pxPerSec)} onChange={(e) => setLayout((l) => ({ ...l, pxPerSec: Number(e.target.value) }))} className="w-20" /></label>
          <button className="btn px-2 py-1 text-xs" onClick={() => apply([{ op: "mark", atSec: playheadSec, label: "" }])} title="M">◆ {tr("ed.marker")}</button>
          {inOut.in !== undefined || inOut.out !== undefined ? <span className="rounded bg-accent/20 px-2 py-1">I {inOut.in?.toFixed(2) ?? "—"} · O {inOut.out?.toFixed(2) ?? "—"}</span> : null}
          <span className="flex-1" />
          <button className="btn px-2 py-1 text-xs" onClick={() => setHelp(true)} aria-label={tr("ed.shortcuts")}>?</button>
          <button className="btn px-2 py-1 text-xs" onClick={() => startRender("draft")} disabled={!canRender} title={canRender ? "" : t["auth.verifyFirst"]}>{t["studio.render"]} · Draft</button>
          <button className="btn btn-primary px-2 py-1 text-xs" onClick={() => startRender("social")} disabled={!canRender} title={canRender ? "" : t["auth.verifyFirst"]}>{t["studio.render"]} · 1080p</button>
            <a className="btn px-2 py-1 text-xs" href={`/app/p/${projectId}/export`}>{t["export.title"]} · 4K…</a>
        </div>
        {notice || ed.error ? (
          <p role={notice?.kind === "error" || ed.error ? "alert" : "status"} className={`px-3 py-1 text-xs ${notice?.kind === "error" || ed.error ? "text-danger" : "text-success"}`}>
            {ed.error ?? notice?.text}
            {ed.error ? <button className="ml-2 underline" onClick={() => ed.setError(null)}>×</button> : null}
          </p>
        ) : null}

        <div className="flex min-h-0 flex-1">
          {/* centre: player */}
          <section className="flex min-w-0 flex-1 flex-col items-center justify-center gap-2 bg-black/30 p-2" aria-label={t["studio.preview"]}>
            <div className="w-full" style={{ maxWidth: `min(100%, calc((100vh - ${layout.bottom + 170}px) * ${doc.width / doc.height}))` }}>
              <Player
                ref={player}
                component={Main as unknown as React.ComponentType<Record<string, unknown>>}
                inputProps={inputProps as unknown as Record<string, unknown>}
                durationInFrames={totalFrames}
                fps={doc.fps}
                compositionWidth={doc.width}
                compositionHeight={doc.height}
                playbackRate={rate}
                style={{ width: "100%", aspectRatio: `${doc.width} / ${doc.height}` }}
                controls
                showVolumeControls
                acknowledgeRemotionLicense
              />
            </div>
            {allCodeErrors.length ? (
              <pre role="alert" className="max-h-20 w-full overflow-auto rounded bg-danger/10 p-2 text-[11px] text-danger">{tr("ed.lastGood")}:{"\n"}{allCodeErrors.join("\n")}</pre>
            ) : null}
          </section>
          <Handle dir="x" label="Resize inspector" onDrag={(d) => resize("right", -d)} />
          {/* right: inspector & co */}
          <aside className="flex min-h-0 shrink-0 flex-col border-l border-line bg-surface" style={{ width: rightW }}>
            <div className="flex flex-wrap border-b border-line text-xs" role="tablist">
              {RIGHT_TABS.map((k) => (
                <button key={k} role="tab" aria-selected={rightTab === k} onClick={() => setRightTab(k)} className={`px-2 py-1.5 font-semibold ${rightTab === k ? "border-b-2 border-accent" : "text-muted"}`}>
                  {tabLabel[k]}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              {rightTab === "inspector" ? <InspectorM doc={doc} selection={selection} apply={apply} t={tr} /> : null}
              {rightTab === "ai" ? <GenPanel projectId={projectId} doc={doc} selection={selection} assets={assets} playheadSec={playheadSec} apply={apply} onAssets={loadAssets} L={t as Record<string, string>} locale={locale} /> : null}
              {rightTab === "layers" ? <LayersPanelM doc={doc} selection={selection} setSelection={setSelection} apply={apply} /> : null}
              {rightTab === "code" ? <CodeTabM projectId={projectId} doc={doc} selection={selection} onCompiled={loadCompiled} t={tr} /> : null}
              {rightTab === "audio" ? <AudioPanelM projectId={projectId} doc={doc} selection={selection} assets={assets} apply={apply} onAssets={loadAssets} t={tr} /> : null}
              {rightTab === "transcript" ? <TranscriptPanel projectId={projectId} doc={doc} version={ed.version} playheadSec={playheadSec} onSeek={seek} apply={apply} t={tr} /> : null}
              {rightTab === "history" ? <HistoryPanelM projectId={projectId} tick={ed.historyTick} version={ed.version} restore={ed.restore} undo={ed.undo} redo={ed.redo} canUndo={ed.canUndo} canRedo={ed.canRedo} t={tr} /> : null}
              {rightTab === "comments" ? <CommentsPanel comments={comments} fps={doc.fps} playheadSec={playheadSec} onSeek={seek} reload={loadComments} projectId={projectId} t={tr} /> : null}
              {rightTab === "json" ? (
                <div className="flex h-full min-h-[300px] flex-col">
                  <div className="flex items-center gap-2 border-b border-line p-1 text-xs">
                    <button className="btn px-2 py-0.5 text-xs" disabled={!jsonDirty || jsonErrors.length > 0} onClick={saveJson}>{t["studio.save"]}</button>
                    {jsonDirty ? <button className="text-muted underline" onClick={() => { setJsonDirty(false); setJsonErrors([]); }}>{t["common.cancel"]}</button> : null}
                    <span className={jsonErrors.length ? "text-danger" : "text-success"}>{jsonErrors.length ? `✖ ${jsonErrors.length}` : "✔"}</span>
                  </div>
                  <div className="min-h-0 flex-1">
                    <Editor language="json" theme="vs-dark" value={jsonText} onChange={onJson} options={{ minimap: { enabled: false }, fontSize: 12, wordWrap: "on", tabSize: 2 }} />
                  </div>
                  {jsonErrors.length ? <ul role="alert" className="max-h-32 overflow-auto border-t border-line p-2 text-xs text-danger">{jsonErrors.map((e) => <li key={e}>{e}</li>)}</ul> : null}
                </div>
              ) : null}
            </div>
          </aside>
        </div>

        <Handle dir="y" label="Resize timeline" onDrag={(d) => resize("bottom", -d)} />
        <div className="shrink-0 border-t border-line bg-bg" style={{ height: layout.bottom }}>
          <Timeline
            doc={doc}
            playheadSec={playheadSec}
            onSeek={seek}
            selection={selection}
            setSelection={setSelection}
            pxPerSec={layout.pxPerSec}
            setPxPerSec={(n) => setLayout((l) => ({ ...l, pxPerSec: n }))}
            ripple={ripple}
            snapOn={snapOn}
            inOut={inOut}
            comments={comments}
            media={media}
            apply={apply}
            onTrackOp={(op) => void apply([op])}
            t={tr}
          />
        </div>
      </div>
      {help ? <ShortcutsDialog onClose={() => setHelp(false)} t={tr} /> : null}
    </div>
  );
}
