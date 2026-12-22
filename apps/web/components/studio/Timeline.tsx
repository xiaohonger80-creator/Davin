"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AudioTrack, CompositionDoc, EditOp, Track } from "@kvaos/shared";
import type { useMediaCache } from "./media";

/**
 * Canvas timeline. Only the visible time window is drawn, so 10-minute / 200-clip projects stay smooth.
 * Drag a clip to move it (also to another track of the same kind), drag its edges to trim; snapping to the
 * playhead, clip edges, markers and in/out points (8 px). The ruler seeks; markers and comments sit on it.
 */

export type Row = { kind: "visual"; track: Track } | { kind: "audio"; track: AudioTrack };
type Block = { id: string; row: number; start: number; end: number; label: string; color: string; src?: string; trim: number; rate: number; type: string; hidden?: boolean; locked?: boolean; tag?: string; fadeIn?: number; fadeOut?: number };
type Drag = { mode: "move" | "start" | "end"; id: string; x0: number; y0: number; start: number; end: number; row: number; dSec: number; toRow: number; moved: boolean };

export const RULER = 26;
const ROW_V = 46;
const ROW_A = 38;
const HEAD = 156;
const EDGE = 6;

const COLORS: Record<string, string> = {
  video: "#2563eb", image: "#0891b2", text: "#9333ea", caption: "#c026d3", shape: "#64748b", gradient: "#475569", code: "#ea580c",
  voice: "#16a34a", music: "#0d9488", sfx: "#ca8a04", original: "#4b5563",
};
export const LABEL_COLORS: Record<string, string> = { red: "#ef4444", orange: "#f97316", yellow: "#eab308", green: "#22c55e", blue: "#3b82f6", purple: "#a855f7" };

export const rowsOf = (doc: CompositionDoc): Row[] => [...[...doc.tracks].reverse().map((track) => ({ kind: "visual" as const, track })), ...doc.audio.map((track) => ({ kind: "audio" as const, track }))];

const fmt = (t: number) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s < 10 ? "0" : ""}${s.toFixed(s % 1 ? 1 : 0)}`;
};

export function Timeline(props: {
  doc: CompositionDoc;
  playheadSec: number;
  onSeek: (sec: number) => void;
  selection: string[];
  setSelection: (ids: string[]) => void;
  pxPerSec: number;
  setPxPerSec: (n: number) => void;
  ripple: boolean;
  snapOn: boolean;
  inOut: { in?: number; out?: number };
  comments: Array<{ id: string; atSec: number; resolved: boolean; text: string }>;
  media: ReturnType<typeof useMediaCache>;
  apply: (ops: EditOp[], summary?: string) => Promise<boolean>;
  onTrackOp: (op: EditOp) => void;
  t: (k: string) => string;
}) {
  const { doc, pxPerSec, playheadSec, selection } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState({ left: 0, width: 800 });
  const drag = useRef<Drag | null>(null);
  const [dragTick, setDragTick] = useState(0);
  const [hover, setHover] = useState<string>("default");

  const rows = useMemo(() => rowsOf(doc), [doc]);
  const rowTop = useMemo(() => {
    const tops: number[] = [];
    let y = RULER;
    for (const r of rows) {
      tops.push(y);
      y += r.kind === "visual" ? ROW_V : ROW_A;
    }
    return { tops, height: y + 8 };
  }, [rows]);
  const rowH = (i: number) => (rows[i]?.kind === "visual" ? ROW_V : ROW_A);

  const blocks = useMemo<Block[]>(() => {
    const out: Block[] = [];
    rows.forEach((r, row) => {
      if (r.kind === "visual")
        for (const l of r.track.layers)
          out.push({ id: l.id, row, start: l.startSec, end: l.startSec + l.durationSec, label: l.name || (l.type === "text" || l.type === "caption" ? String((l.props?.text as string) ?? l.id) : l.id), color: COLORS[l.type] ?? "#555", src: l.src, trim: l.trimStartSec ?? 0, rate: l.playbackRate ?? 1, type: l.type, hidden: l.hidden || r.track.hidden, locked: l.locked || r.track.locked, tag: l.label });
      else
        for (const c of r.track.clips) {
          const end = c.durationSec !== undefined ? c.startSec + c.durationSec : doc.durationSec;
          out.push({ id: c.id!, row, start: c.startSec, end, label: c.src.replace(/^asset:/, "").split("/").pop() ?? c.id!, color: COLORS[r.track.kind] ?? "#555", src: c.src, trim: c.trimStartSec ?? 0, rate: c.playbackRate ?? 1, type: r.track.kind, hidden: r.track.muted, locked: r.track.locked, fadeIn: c.fadeInSec, fadeOut: c.fadeOutSec });
        }
    });
    return out;
  }, [rows, doc.durationSec]);

  const totalSec = Math.max(doc.durationSec, ...blocks.map((b) => b.end)) + 5;
  const contentW = Math.ceil(totalSec * pxPerSec);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const upd = () => setView({ left: el.scrollLeft, width: el.clientWidth - HEAD });
    upd();
    const ro = new ResizeObserver(upd);
    ro.observe(el);
    el.addEventListener("scroll", upd, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", upd);
    };
  }, []);

  // Keep the playhead in view while playing.
  useEffect(() => {
    const el = scroller.current;
    if (!el || drag.current) return;
    const x = playheadSec * pxPerSec;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - HEAD - 40) el.scrollLeft = Math.max(0, x - 80);
  }, [playheadSec, pxPerSec]);

  const snapPoints = useCallback(
    (exceptId: string) => {
      const pts = [0, playheadSec, doc.durationSec, ...(doc.markers ?? []).map((m) => m.atSec)];
      if (props.inOut.in !== undefined) pts.push(props.inOut.in);
      if (props.inOut.out !== undefined) pts.push(props.inOut.out);
      for (const b of blocks) if (b.id !== exceptId) pts.push(b.start, b.end);
      return pts;
    },
    [blocks, playheadSec, doc.durationSec, doc.markers, props.inOut],
  );
  const snapT = useCallback(
    (t: number, exceptId: string) => {
      if (!props.snapOn) return t;
      let best = t;
      let bestD = 8 / pxPerSec;
      for (const p of snapPoints(exceptId)) {
        const d = Math.abs(p - t);
        if (d < bestD) [best, bestD] = [p, d];
      }
      return best;
    },
    [props.snapOn, pxPerSec, snapPoints],
  );

  /* ------------------------------------------------------------ drawing */
  const draw = useCallback(() => {
    const cv = canvas.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, view.width);
    const H = rowTop.height;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
    }
    const g = cv.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const t0 = view.left / pxPerSec;
    const t1 = (view.left + W) / pxPerSec;
    const X = (t: number) => t * pxPerSec - view.left;

    // rows
    rows.forEach((_, i) => {
      g.fillStyle = i % 2 ? "rgba(255,255,255,0.025)" : "rgba(255,255,255,0.045)";
      g.fillRect(0, rowTop.tops[i]!, W, rowH(i) - 2);
    });
    // beyond the end
    if (X(doc.durationSec) < W) {
      g.fillStyle = "rgba(0,0,0,0.35)";
      g.fillRect(Math.max(0, X(doc.durationSec)), RULER, W, H);
    }
    // in/out
    const { in: tin, out: tout } = props.inOut;
    if (tin !== undefined || tout !== undefined) {
      const a = X(tin ?? 0);
      const b = X(tout ?? doc.durationSec);
      g.fillStyle = "rgba(56,189,248,0.12)";
      g.fillRect(a, 0, b - a, H);
    }

    // ruler
    g.fillStyle = "#0b1020";
    g.fillRect(0, 0, W, RULER);
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    const major = steps.find((s) => s * pxPerSec >= 70) ?? 600;
    const minor = steps.find((s) => s * pxPerSec >= 10) ?? major;
    g.strokeStyle = "rgba(255,255,255,0.25)";
    g.fillStyle = "rgba(255,255,255,0.7)";
    g.font = "10px system-ui, sans-serif";
    g.beginPath();
    for (let t = Math.floor(t0 / minor) * minor; t <= t1; t += minor) {
      const x = Math.round(X(t)) + 0.5;
      const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
      g.moveTo(x, isMajor ? 10 : 18);
      g.lineTo(x, RULER);
      if (isMajor) g.fillText(fmt(Math.round(t * 10) / 10), x + 3, 10);
    }
    g.stroke();
    // markers
    for (const m of doc.markers ?? []) {
      const x = X(m.atSec);
      if (x < -60 || x > W + 4) continue;
      g.fillStyle = m.color ?? "#f59e0b";
      g.beginPath();
      g.moveTo(x - 5, RULER - 9);
      g.lineTo(x + 5, RULER - 9);
      g.lineTo(x, RULER - 2);
      g.fill();
      if (m.label) {
        g.fillStyle = "rgba(255,255,255,0.85)";
        g.fillText(m.label.slice(0, 20), x + 6, RULER - 3);
      }
      g.fillStyle = (m.color ?? "#f59e0b") + "55";
      g.fillRect(x, RULER, 1, H);
    }
    // comments
    for (const c of props.comments) {
      const x = X(c.atSec);
      if (x < -6 || x > W + 6) continue;
      g.fillStyle = c.resolved ? "rgba(148,163,184,0.6)" : "#facc15";
      g.beginPath();
      g.arc(x, 20, 3.5, 0, Math.PI * 2);
      g.fill();
    }

    // clips
    const d = drag.current;
    for (const b of blocks) {
      let s = b.start;
      let e = b.end;
      let row = b.row;
      if (d && d.id === b.id && d.moved) {
        if (d.mode === "move") [s, e, row] = [d.start + d.dSec, d.end + d.dSec, d.toRow];
        else if (d.mode === "start") s = Math.min(d.end - 1 / doc.fps, d.start + d.dSec);
        else e = Math.max(d.start + 1 / doc.fps, d.end + d.dSec);
      }
      if (e < t0 || s > t1) continue;
      const x = X(s);
      const w = Math.max(2, (e - s) * pxPerSec);
      const y = rowTop.tops[row]! + 2;
      const h = rowH(row) - 6;
      const sel = selection.includes(b.id);
      g.save();
      g.globalAlpha = b.hidden ? 0.4 : 1;
      g.beginPath();
      g.roundRect(x, y, w, h, 5);
      g.fillStyle = b.color + "cc";
      g.fill();
      g.clip();
      // filmstrip / waveform
      if (b.src && b.type === "video") {
        const st = props.media.getStrip(b.src);
        if (st) {
          const tw = (h * 16) / 9;
          const xs = Math.max(x, 0);
          for (let tx = x + Math.floor((xs - x) / tw) * tw; tx < Math.min(x + w, W); tx += tw) {
            const srcT = b.trim + ((tx - x) / pxPerSec) * b.rate;
            const idx = Math.min(st.fs.count - 1, Math.max(0, Math.floor(srcT / st.fs.everySec)));
            g.globalAlpha = (b.hidden ? 0.4 : 1) * 0.75;
            g.drawImage(st.img, (idx % st.fs.cols) * st.fs.w, Math.floor(idx / st.fs.cols) * st.fs.h, st.fs.w, st.fs.h, tx, y, tw, h * 0.62);
          }
          g.globalAlpha = b.hidden ? 0.4 : 1;
        }
      }
      if (b.src && b.type !== "image") {
        const pk = props.media.getPeaks(b.src);
        if (pk) {
          const isA = rows[row]!.kind === "audio";
          const top = isA ? y + 3 : y + h * 0.64;
          const hh = isA ? h - 6 : h * 0.34;
          const mid = top + hh / 2;
          g.fillStyle = "rgba(255,255,255,0.55)";
          const xa = Math.max(x, 0);
          const xb = Math.min(x + w, W);
          for (let px = Math.floor(xa); px < xb; px++) {
            const srcT = b.trim + ((px - x) / pxPerSec) * b.rate;
            const i0 = Math.floor(srcT * pk.perSec);
            const i1 = Math.max(i0 + 1, Math.floor((srcT + b.rate / pxPerSec) * pk.perSec));
            let v = 0;
            for (let i = i0; i < i1 && i < pk.data.length; i++) v = Math.max(v, pk.data[i]!);
            const a = (v / 255) * (hh / 2);
            g.fillRect(px, mid - a, 1, Math.max(1, a * 2));
          }
        }
      }
      // fades
      if (b.fadeIn) {
        g.fillStyle = "rgba(0,0,0,0.35)";
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + b.fadeIn * pxPerSec, y);
        g.lineTo(x, y + h);
        g.fill();
      }
      if (b.fadeOut) {
        g.fillStyle = "rgba(0,0,0,0.35)";
        g.beginPath();
        g.moveTo(x + w, y);
        g.lineTo(x + w - b.fadeOut * pxPerSec, y);
        g.lineTo(x + w, y + h);
        g.fill();
      }
      if (b.tag && LABEL_COLORS[b.tag]) {
        g.fillStyle = LABEL_COLORS[b.tag]!;
        g.fillRect(x, y, w, 3);
      }
      if (b.locked) {
        g.strokeStyle = "rgba(0,0,0,0.25)";
        g.beginPath();
        for (let k = x - h; k < x + w; k += 8) {
          g.moveTo(k, y + h);
          g.lineTo(k + h, y);
        }
        g.stroke();
      }
      g.fillStyle = "white";
      g.font = "11px system-ui, sans-serif";
      g.fillText(b.label.slice(0, 60), Math.max(x, 0) + 5, y + 13);
      g.restore();
      g.lineWidth = sel ? 2 : 1;
      g.strokeStyle = sel ? "#fde047" : "rgba(255,255,255,0.18)";
      g.beginPath();
      g.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, 5);
      g.stroke();
    }

    // playhead
    const px = Math.round(X(playheadSec)) + 0.5;
    g.strokeStyle = "#f43f5e";
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(px, 0);
    g.lineTo(px, H);
    g.stroke();
    g.fillStyle = "#f43f5e";
    g.beginPath();
    g.moveTo(px - 6, 0);
    g.lineTo(px + 6, 0);
    g.lineTo(px, 8);
    g.fill();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, pxPerSec, rows, rowTop, blocks, selection, playheadSec, doc.durationSec, doc.markers, doc.fps, props.inOut, props.comments, props.media.tick, dragTick]);

  useEffect(() => {
    const h = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(h);
  }, [draw]);

  /* ------------------------------------------------------------ interaction */
  const hit = (cx: number, cy: number) => {
    const t = (cx + view.left) / pxPerSec;
    const row = rowTop.tops.findIndex((top, i) => cy >= top && cy < top + rowH(i));
    if (row < 0) return { t, row, block: null as Block | null, mode: "move" as Drag["mode"] };
    for (let k = blocks.length - 1; k >= 0; k--) {
      const b = blocks[k]!;
      if (b.row !== row) continue;
      const x0 = b.start * pxPerSec - view.left;
      const x1 = b.end * pxPerSec - view.left;
      if (cx >= x0 - 2 && cx <= x1 + 2) {
        const mode: Drag["mode"] = cx - x0 <= EDGE ? "start" : x1 - cx <= EDGE ? "end" : "move";
        return { t, row, block: b, mode };
      }
    }
    return { t, row, block: null, mode: "move" as Drag["mode"] };
  };

  const local = (e: React.PointerEvent | React.MouseEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { cx: e.clientX - r.left, cy: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const { cx, cy } = local(e);
    if (cy < RULER) {
      const t = Math.max(0, Math.min(doc.durationSec, (cx + view.left) / pxPerSec));
      if (e.altKey) {
        const m = (doc.markers ?? []).find((mk) => Math.abs(mk.atSec * pxPerSec - view.left - cx) < 6);
        if (m) void props.apply([{ op: "mark", atSec: m.atSec, label: "", remove: true, markerId: m.id }]);
        return;
      }
      props.onSeek(t);
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      drag.current = { mode: "move", id: "__scrub", x0: cx, y0: cy, start: 0, end: 0, row: -1, dSec: 0, toRow: -1, moved: false };
      return;
    }
    const h = hit(cx, cy);
    if (!h.block) {
      if (!e.shiftKey) props.setSelection([]);
      props.onSeek(Math.max(0, Math.min(doc.durationSec, h.t)));
      return;
    }
    const b = h.block;
    if (e.shiftKey || e.metaKey || e.ctrlKey) props.setSelection(selection.includes(b.id) ? selection.filter((s) => s !== b.id) : [...selection, b.id]);
    else if (!selection.includes(b.id)) props.setSelection([b.id]);
    if (b.locked) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode: h.mode, id: b.id, x0: cx, y0: cy, start: b.start, end: b.end, row: b.row, dSec: 0, toRow: b.row, moved: false };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const { cx, cy } = local(e);
    const d = drag.current;
    if (!d) {
      if (cy < RULER) return setHover("text");
      const h = hit(cx, cy);
      setHover(h.block ? (h.block.locked ? "not-allowed" : h.mode === "move" ? "grab" : "ew-resize") : "default");
      return;
    }
    if (d.id === "__scrub") {
      props.onSeek(Math.max(0, Math.min(doc.durationSec, (cx + view.left) / pxPerSec)));
      return;
    }
    if (!d.moved && Math.abs(cx - d.x0) < 3 && Math.abs(cy - d.y0) < 3) return;
    d.moved = true;
    let dSec = (cx - d.x0) / pxPerSec;
    if (d.mode === "move") {
      const s = snapT(d.start + dSec, d.id);
      const e2 = snapT(d.end + dSec, d.id);
      dSec = Math.abs(s - (d.start + dSec)) <= Math.abs(e2 - (d.end + dSec)) ? s - d.start : e2 - d.end;
      dSec = Math.max(-d.start, dSec);
      const row = rowTop.tops.findIndex((top, i) => cy >= top && cy < top + rowH(i));
      d.toRow = row >= 0 && rows[row]!.kind === rows[d.row]!.kind && !rows[row]!.track.locked ? row : d.toRow;
    } else if (d.mode === "start") dSec = snapT(d.start + dSec, d.id) - d.start;
    else dSec = snapT(d.end + dSec, d.id) - d.end;
    d.dSec = dSec;
    setDragTick((n) => n + 1);
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    setDragTick((n) => n + 1);
    if (!d || d.id === "__scrub" || !d.moved || Math.abs(d.dSec) < 1e-6 && d.toRow === d.row) return;
    const fps = doc.fps;
    if (d.mode === "move") {
      const op: EditOp = { op: "move", id: d.id, toSec: Math.max(0, d.start + d.dSec) };
      if (d.toRow !== d.row) (op as { trackId?: string }).trackId = rows[d.toRow]!.track.id;
      void props.apply([op]);
    } else if (d.mode === "start") void props.apply([{ op: "trim", id: d.id, side: "start", toSec: Math.max(0, Math.min(d.end - 1 / fps, d.start + d.dSec)), ripple: props.ripple }]);
    else void props.apply([{ op: "trim", id: d.id, side: "end", toSec: Math.max(d.start + 1 / fps, d.end + d.dSec), ripple: props.ripple }]);
  };

  const onWheel = (e: React.WheelEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const el = scroller.current!;
    const { cx } = local(e);
    const tAt = (cx + el.scrollLeft) / pxPerSec;
    const next = Math.min(800, Math.max(2, pxPerSec * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    props.setPxPerSec(next);
    requestAnimationFrame(() => (el.scrollLeft = Math.max(0, tAt * next - cx)));
  };

  // ctrl+wheel must be cancelable (React's wheel listener is passive)
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const stop = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) e.preventDefault();
    };
    el.addEventListener("wheel", stop, { passive: false });
    return () => el.removeEventListener("wheel", stop);
  }, []);

  const T = props.t;
  return (
    <div ref={scroller} className="relative h-full overflow-auto" onWheel={onWheel} aria-label="Timeline">
      <div style={{ width: contentW + HEAD, height: rowTop.height }} className="relative">
        <div className="sticky left-0 z-10 bg-surface" style={{ width: HEAD, height: rowTop.height }}>
          <div className="flex items-center gap-1 px-2 text-[11px] text-muted" style={{ height: RULER }}>{fmt(playheadSec)} / {fmt(doc.durationSec)}</div>
          {rows.map((r, i) => (
            <div key={r.track.id} className="flex items-center gap-1 border-b border-line/40 px-2 text-xs" style={{ height: rowH(i) }}>
              <span className="min-w-0 flex-1 truncate" title={r.track.id}>
                {r.kind === "visual" ? "▣" : "♪"} {r.track.name || r.track.id}
              </span>
              {r.kind === "visual" ? (
                <button className={`rounded px-1 ${r.track.hidden ? "text-muted" : ""}`} title={T("ed.layers")} aria-pressed={!r.track.hidden} onClick={() => props.onTrackOp({ op: "track_update", trackId: r.track.id, patch: { hidden: !r.track.hidden } })}>{r.track.hidden ? "◌" : "◉"}</button>
              ) : (
                <button className={`rounded px-1 font-bold ${r.track.muted ? "text-danger" : "text-muted"}`} title="Mute" aria-pressed={!!r.track.muted} onClick={() => props.onTrackOp({ op: "track_update", trackId: r.track.id, patch: { muted: !r.track.muted } })}>M</button>
              )}
              <button className={`rounded px-1 font-bold ${r.track.solo ? "text-warning" : "text-muted"}`} title="Solo" aria-pressed={!!r.track.solo} onClick={() => props.onTrackOp({ op: "track_update", trackId: r.track.id, patch: { solo: !r.track.solo } })}>S</button>
              <button className={`rounded px-1 ${r.track.locked ? "text-accent" : "text-muted"}`} title="Lock" aria-pressed={!!r.track.locked} onClick={() => props.onTrackOp({ op: "track_update", trackId: r.track.id, patch: { locked: !r.track.locked } })}>{r.track.locked ? "🔒" : "🔓"}</button>
            </div>
          ))}
        </div>
        <canvas
          ref={canvas}
          className="absolute top-0 touch-none"
          style={{ left: HEAD + view.left, cursor: drag.current?.mode === "move" && drag.current.id !== "__scrub" ? "grabbing" : hover }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={(e) => {
            const { cx, cy } = local(e);
            const h = hit(cx, cy);
            if (h.block) props.onSeek(Math.max(h.block.start, Math.min(h.block.end, h.t)));
          }}
        />
      </div>
    </div>
  );
}
