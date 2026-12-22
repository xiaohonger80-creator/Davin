import { z } from "zod";
import {
  AnimPresetSchema,
  AudioClipSchema,
  CssColor,
  EffectSchema,
  EasingSchema,
  LayerSchema,
  LUT_NAMES,
  validateComposition,
  type AudioClip,
  type AudioTrack,
  type CompositionDoc,
  type Layer,
  type Track,
} from "./composition";

/**
 * Edit operations: the ONLY way a composition changes, for people (Studio) and Davin (timeline_edit).
 * Every op is a pure function `(doc, op) => doc`; `applyOps` runs a list, validates the result and returns
 * `{ doc, diff }` with a readable summary ("Ripple delete 3 ranges, −2.4 s").
 * All times are in seconds and are snapped to the frame grid of `doc.fps`.
 */

/* ------------------------------------------------------------------ schemas */

const id = z.string().min(1);
const sec = z.number().min(0);
const CaptionLineSchema = z.object({ startSec: sec, endSec: sec, text: z.string() });
const RangeSchema = z.object({ startSec: sec, endSec: sec });

export const EditOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("insert"), trackId: id, layer: LayerSchema.optional(), clip: AudioClipSchema.optional(), ripple: z.boolean().optional() }),
  z.object({ op: z.literal("overwrite"), trackId: id, layer: LayerSchema.optional(), clip: AudioClipSchema.optional() }),
  z.object({ op: z.literal("trim"), id, side: z.enum(["start", "end"]), toSec: sec, ripple: z.boolean().optional() }),
  z.object({ op: z.literal("split"), atSec: sec, ids: z.array(id).optional() }),
  z.object({ op: z.literal("ripple_delete"), ids: z.array(id).optional(), ranges: z.array(RangeSchema).optional(), trackIds: z.array(id).optional() }),
  z.object({ op: z.literal("delete"), ids: z.array(id).min(1) }),
  z.object({ op: z.literal("move"), id, toSec: sec, trackId: id.optional() }),
  z.object({ op: z.literal("duplicate"), id, toSec: sec.optional() }),
  z.object({ op: z.literal("set_speed"), id, rate: z.number().min(0.1).max(16), ripple: z.boolean().optional() }),
  z.object({ op: z.literal("add_transition"), id, side: z.enum(["in", "out", "both"]), type: AnimPresetSchema.shape.type, durationSec: z.number().positive().max(5).default(0.5) }),
  z.object({ op: z.literal("add_effect"), id, effect: EffectSchema }),
  z.object({ op: z.literal("keyframe"), id, prop: z.enum(["x", "y", "scale", "rotate", "opacity"]), t: sec, v: z.number(), ease: EasingSchema.optional(), remove: z.boolean().optional() }),
  z.object({ op: z.literal("reframe"), width: z.number().int().positive(), height: z.number().int().positive() }),
  z.object({ op: z.literal("duck_music"), trackId: id, underTrackId: id, db: z.number().min(-40).max(0).default(-12) }),
  z.object({ op: z.literal("normalize_loudness"), targetLufs: z.number().min(-40).max(-5) }),
  z.object({ op: z.literal("apply_lut"), ids: z.array(id).optional(), name: z.enum(LUT_NAMES).nullable(), intensity: z.number().min(0).max(1).default(1) }),
  z.object({ op: z.literal("add_captions"), lines: z.array(CaptionLineSchema), layerId: id.optional(), trackId: id.optional(), props: z.record(z.string(), z.unknown()).optional() }),
  z.object({ op: z.literal("replace_clip"), id, src: z.string().min(1), durationSec: z.number().positive().optional() }),
  z.object({ op: z.literal("mark"), atSec: sec, label: z.string().default(""), color: z.string().optional(), remove: z.boolean().optional(), markerId: id.optional() }),
  z.object({ op: z.literal("update"), id, patch: z.record(z.string(), z.unknown()) }),
  z.object({ op: z.literal("track_update"), trackId: id, patch: z.record(z.string(), z.unknown()) }),
  z.object({ op: z.literal("add_track"), kind: z.enum(["visual", "voice", "music", "sfx", "original"]), trackId: id.optional(), name: z.string().optional(), index: z.number().int().min(0).optional() }),
  z.object({ op: z.literal("reorder_track"), trackId: id, toIndex: z.number().int().min(0) }),
  z.object({ op: z.literal("set_fps"), fps: z.number().int().positive().max(240) }),
  z.object({ op: z.literal("set_duration"), durationSec: z.number().positive() }),
  z.object({ op: z.literal("set_background"), color: CssColor }),
]);
export type EditOp = z.infer<typeof EditOpSchema>;

export class EditError extends Error {}

/* ------------------------------------------------------------------ helpers */

const EPS = 1e-6;
const clone = <T>(v: T): T => structuredClone(v);
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
/** Snap to the frame grid. */
export const snap = (t: number, fps: number) => r6(Math.round(t * fps) / fps);

type Found =
  | { kind: "layer"; track: Track; trackIndex: number; index: number; item: Layer }
  | { kind: "clip"; track: AudioTrack; trackIndex: number; index: number; item: AudioClip };

/** Give every audio clip a stable id ("<track>-c<n>"). */
export const ensureClipIds = (doc: CompositionDoc): CompositionDoc => {
  const used = new Set<string>(doc.tracks.flatMap((t) => t.layers.map((l) => l.id)));
  for (const a of doc.audio) for (const c of a.clips) if (c.id) used.add(c.id);
  for (const a of doc.audio)
    a.clips.forEach((c, i) => {
      if (c.id) return;
      let n = i + 1;
      while (used.has(`${a.id}-c${n}`)) n++;
      c.id = `${a.id}-c${n}`;
      used.add(c.id);
    });
  return doc;
};

const allIds = (doc: CompositionDoc) => new Set([...doc.tracks.flatMap((t) => t.layers.map((l) => l.id)), ...doc.audio.flatMap((a) => a.clips.map((c) => c.id ?? ""))]);

export const newItemId = (doc: CompositionDoc, base: string) => {
  const ids = allIds(doc);
  const stem = base.replace(/(-\d+)+$/, "");
  let n = 2;
  while (ids.has(`${stem}-${n}`)) n++;
  return `${stem}-${n}`;
};

export const findItem = (doc: CompositionDoc, itemId: string): Found => {
  for (const [ti, t] of doc.tracks.entries()) {
    const i = t.layers.findIndex((l) => l.id === itemId);
    if (i >= 0) return { kind: "layer", track: t, trackIndex: ti, index: i, item: t.layers[i]! };
  }
  for (const [ti, a] of doc.audio.entries()) {
    const i = a.clips.findIndex((c) => c.id === itemId);
    if (i >= 0) return { kind: "clip", track: a, trackIndex: ti, index: i, item: a.clips[i]! };
  }
  throw new EditError(`No layer or audio clip with id "${itemId}"`);
};

const isMedia = (l: Layer) => l.type === "video";
const clipEnd = (c: AudioClip) => (c.durationSec === undefined ? Infinity : c.startSec + c.durationSec);
const layerEnd = (l: Layer) => l.startSec + l.durationSec;

const assertUnlocked = (f: Found) => {
  if (f.track.locked) throw new EditError(`Track "${f.track.id}" is locked`);
  if (f.kind === "layer" && f.item.locked) throw new EditError(`Layer "${f.item.id}" is locked`);
};

/** Shift (and drop outside [0, newDur)) time-relative data of a layer: keyframes and caption lines. */
const shiftLayerInner = (l: Layer, delta: number, newDur: number) => {
  if (l.keyframes) {
    for (const k of Object.keys(l.keyframes) as Array<keyof NonNullable<Layer["keyframes"]>>) {
      const list = l.keyframes[k]!.map((f) => ({ ...f, t: r6(f.t + delta) })).filter((f) => f.t >= -EPS && f.t <= newDur + EPS);
      if (list.length) l.keyframes[k] = list;
      else delete l.keyframes[k];
    }
  }
  const lines = l.props?.lines as Array<{ startSec: number; endSec: number; text: string }> | undefined;
  if (l.type === "caption" && Array.isArray(lines))
    l.props = {
      ...l.props,
      lines: lines
        .map((x) => ({ ...x, startSec: r6(Math.max(0, x.startSec + delta)), endSec: r6(Math.min(newDur, x.endSec + delta)) }))
        .filter((x) => x.endSec - x.startSec > EPS),
    };
};

/** Remove [a, b) (relative to the layer start) from inside a layer: keyframes and caption lines after b move left. */
const cutLayerInner = (l: Layer, a: number, b: number) => {
  const gap = b - a;
  const move = (t: number) => (t >= b ? t - gap : t);
  if (l.keyframes)
    for (const k of Object.keys(l.keyframes) as Array<keyof NonNullable<Layer["keyframes"]>>)
      l.keyframes[k] = l.keyframes[k]!.filter((f) => f.t < a || f.t >= b).map((f) => ({ ...f, t: r6(move(f.t)) }));
  const lines = l.props?.lines as Array<{ startSec: number; endSec: number; text: string }> | undefined;
  if (l.type === "caption" && Array.isArray(lines))
    l.props = {
      ...l.props,
      lines: lines
        .filter((x) => !(x.startSec >= a && x.endSec <= b))
        .map((x) => ({ ...x, startSec: r6(x.startSec >= b ? x.startSec - gap : Math.min(x.startSec, a)), endSec: r6(x.endSec >= b ? x.endSec - gap : Math.min(x.endSec, a)) }))
        .filter((x) => x.endSec - x.startSec > EPS),
    };
};

/** Split a layer at absolute time `at`; returns the right part (new id) or null when `at` is outside. */
const splitLayer = (doc: CompositionDoc, l: Layer, at: number): Layer | null => {
  if (at <= l.startSec + EPS || at >= layerEnd(l) - EPS) return null;
  const local = at - l.startSec;
  const right = clone(l);
  right.id = newItemId(doc, l.id);
  right.startSec = r6(at);
  right.durationSec = r6(l.durationSec - local);
  if (isMedia(l)) right.trimStartSec = r6((l.trimStartSec ?? 0) + local * (l.playbackRate ?? 1));
  shiftLayerInner(right, -local, right.durationSec);
  l.durationSec = r6(local);
  shiftLayerInner(l, 0, l.durationSec);
  // The enter animation stays on the left part, the exit animation on the right part.
  delete right.enter;
  delete l.exit;
  return right;
};

const splitClip = (doc: CompositionDoc, c: AudioClip, at: number): AudioClip | null => {
  if (at <= c.startSec + EPS || at >= clipEnd(c) - EPS) return null;
  const local = at - c.startSec;
  const right: AudioClip = { ...clone(c), id: newItemId(doc, c.id ?? "clip"), startSec: r6(at), trimStartSec: r6((c.trimStartSec ?? 0) + local * (c.playbackRate ?? 1)) };
  if (c.durationSec !== undefined) right.durationSec = r6(c.durationSec - local);
  delete right.fadeInSec;
  c.durationSec = r6(local);
  delete c.fadeOutSec;
  return right;
};

/** Remove [a, b) from one track's items and pull later items left by (b - a) when `ripple`. */
const cutRangeLayers = (doc: CompositionDoc, t: Track, a: number, b: number, ripple: boolean) => {
  const gap = b - a;
  const out: Layer[] = [];
  for (const l of t.layers) {
    const s = l.startSec;
    const e = layerEnd(l);
    if (e <= a + EPS) out.push(l);
    else if (s >= b - EPS) {
      if (ripple) l.startSec = r6(s - gap);
      out.push(l);
    } else if (s >= a - EPS && e <= b + EPS) {
      /* fully inside: removed */
    } else if (s < a && e > b) {
      // Covers the range: media is cut into two parts; graphics just get shorter.
      if (isMedia(l) && ripple) {
        const right = splitLayer(doc, l, b)!;
        l.durationSec = r6(a - s);
        right.startSec = r6(a);
        out.push(l, right);
      } else if (ripple) {
        cutLayerInner(l, a - s, b - s);
        l.durationSec = r6(l.durationSec - gap);
        out.push(l);
      } else {
        const right = splitLayer(doc, l, b)!;
        l.durationSec = r6(a - s);
        out.push(l, right);
      }
    } else if (s < a) {
      l.durationSec = r6(a - s);
      shiftLayerInner(l, 0, l.durationSec);
      delete l.exit;
      out.push(l);
    } else {
      // Starts inside the range, ends after it.
      const cut = b - s;
      if (isMedia(l)) l.trimStartSec = r6((l.trimStartSec ?? 0) + cut * (l.playbackRate ?? 1));
      l.durationSec = r6(e - b);
      shiftLayerInner(l, -cut, l.durationSec);
      l.startSec = r6(ripple ? a : b);
      delete l.enter;
      out.push(l);
    }
  }
  t.layers = out;
};

const cutRangeClips = (doc: CompositionDoc, t: AudioTrack, a: number, b: number, ripple: boolean) => {
  const gap = b - a;
  const out: AudioClip[] = [];
  for (const c of t.clips) {
    const s = c.startSec;
    const e = clipEnd(c);
    if (e <= a + EPS) out.push(c);
    else if (s >= b - EPS) {
      if (ripple) c.startSec = r6(s - gap);
      out.push(c);
    } else if (s >= a - EPS && e <= b + EPS) {
      /* removed */
    } else if (s < a && e > b) {
      const right = splitClip(doc, c, b)!;
      c.durationSec = r6(a - s);
      if (ripple) right.startSec = r6(a);
      out.push(c, right);
    } else if (s < a) {
      c.durationSec = r6(a - s);
      delete c.fadeOutSec;
      out.push(c);
    } else {
      const cut = b - s;
      c.trimStartSec = r6((c.trimStartSec ?? 0) + cut * (c.playbackRate ?? 1));
      if (c.durationSec !== undefined) c.durationSec = r6(e - b);
      c.startSec = r6(ripple ? a : b);
      delete c.fadeInSec;
      out.push(c);
    }
  }
  t.clips = out;
};

/** Merge overlapping ranges and sort them from last to first (so earlier ranges are not shifted). */
const normalizeRanges = (ranges: Array<{ startSec: number; endSec: number }>, fps: number) => {
  const sorted = ranges
    .map((r) => ({ a: snap(Math.min(r.startSec, r.endSec), fps), b: snap(Math.max(r.startSec, r.endSec), fps) }))
    .filter((r) => r.b - r.a > EPS)
    .sort((x, y) => x.a - y.a);
  const merged: Array<{ a: number; b: number }> = [];
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (last && r.a <= last.b + EPS) last.b = Math.max(last.b, r.b);
    else merged.push({ ...r });
  }
  return merged.reverse();
};

const rippleRanges = (doc: CompositionDoc, ranges: Array<{ startSec: number; endSec: number }>, trackIds?: string[]) => {
  const list = normalizeRanges(ranges, doc.fps);
  const on = (tid: string, locked?: boolean) => !locked && (!trackIds || trackIds.includes(tid));
  for (const { a, b } of list) {
    for (const t of doc.tracks) if (on(t.id, t.locked)) cutRangeLayers(doc, t, a, b, true);
    for (const t of doc.audio) if (on(t.id, t.locked)) cutRangeClips(doc, t, a, b, true);
    if (!trackIds) {
      doc.markers = (doc.markers ?? []).filter((m) => m.atSec < a || m.atSec >= b).map((m) => (m.atSec >= b ? { ...m, atSec: r6(m.atSec - (b - a)) } : m));
      doc.durationSec = r6(Math.max(1 / doc.fps, doc.durationSec - (Math.min(b, doc.durationSec) - Math.min(a, doc.durationSec))));
    }
  }
  return list;
};

/** Move later items on one track right by `delta` (for ripple insert / trim / speed). */
const shiftAfter = (track: Track | AudioTrack, fromSec: number, delta: number, exceptId?: string) => {
  if ("layers" in track) for (const l of track.layers) { if (l.id !== exceptId && l.startSec >= fromSec - EPS) l.startSec = r6(Math.max(0, l.startSec + delta)); }
  else for (const c of track.clips) if (c.id !== exceptId && c.startSec >= fromSec - EPS) c.startSec = r6(Math.max(0, c.startSec + delta));
};

const trackById = (doc: CompositionDoc, trackId: string): { kind: "visual"; track: Track } | { kind: "audio"; track: AudioTrack } => {
  const v = doc.tracks.find((t) => t.id === trackId);
  if (v) return { kind: "visual", track: v };
  const a = doc.audio.find((t) => t.id === trackId);
  if (a) return { kind: "audio", track: a };
  throw new EditError(`No track with id "${trackId}"`);
};

const snapLayer = (l: Layer, fps: number) => {
  l.startSec = snap(l.startSec, fps);
  l.durationSec = Math.max(1 / fps, snap(l.durationSec, fps));
  if (l.trimStartSec !== undefined) l.trimStartSec = snap(l.trimStartSec, fps);
};
const snapClip = (c: AudioClip, fps: number) => {
  c.startSec = snap(c.startSec, fps);
  if (c.durationSec !== undefined) c.durationSec = Math.max(1 / fps, snap(c.durationSec, fps));
  if (c.trimStartSec !== undefined) c.trimStartSec = snap(c.trimStartSec, fps);
};

const deepMergeProps = (target: Record<string, unknown>, patch: Record<string, unknown>) => {
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete target[k];
    else if (k === "props" || k === "transform" || k === "box") {
      const merged: Record<string, unknown> = { ...((target[k] as object) ?? {}), ...(v as object) };
      for (const [kk, vv] of Object.entries(merged)) if (vv === null) delete merged[kk]; // null = back to the default
      target[k] = merged;
    }
    else target[k] = v;
  }
};

/* ------------------------------------------------------------------ ops */

export const applyOp = (input: CompositionDoc, op: EditOp): CompositionDoc => {
  const doc = ensureClipIds(clone(input));
  const fps = doc.fps;
  switch (op.op) {
    case "insert":
    case "overwrite": {
      const tr = trackById(doc, op.trackId);
      if (tr.track.locked) throw new EditError(`Track "${op.trackId}" is locked`);
      if (tr.kind === "visual") {
        if (!op.layer) throw new EditError("insert into a visual track needs `layer`");
        const l = clone(op.layer);
        if (allIds(doc).has(l.id)) l.id = newItemId(doc, l.id);
        snapLayer(l, fps);
        if (op.op === "overwrite") cutRangeLayers(doc, tr.track, l.startSec, layerEnd(l), false);
        else if (op.ripple) {
          for (const x of [...tr.track.layers]) {
            const right = splitLayer(doc, x, l.startSec);
            if (right) tr.track.layers.push(right);
          }
          shiftAfter(tr.track, l.startSec, l.durationSec);
          const lastEnd = Math.max(...tr.track.layers.map(layerEnd));
          doc.durationSec = Math.max(doc.durationSec, r6(lastEnd));
        }
        tr.track.layers.push(l);
        tr.track.layers.sort((x, y) => x.startSec - y.startSec);
        doc.durationSec = Math.max(doc.durationSec, r6(layerEnd(l)));
      } else {
        if (!op.clip) throw new EditError("insert into an audio track needs `clip`");
        const c = clone(op.clip);
        if (c.durationSec === undefined) throw new EditError("audio clips need durationSec (use the asset's duration) so ducking and timing work");
        if (!c.id || allIds(doc).has(c.id)) c.id = newItemId(doc, c.id ?? `${tr.track.id}-c1`);
        snapClip(c, fps);
        if (op.op === "overwrite") cutRangeClips(doc, tr.track, c.startSec, clipEnd(c), false);
        else if (op.ripple) {
          for (const x of [...tr.track.clips]) {
            const right = splitClip(doc, x, c.startSec);
            if (right) tr.track.clips.push(right);
          }
          shiftAfter(tr.track, c.startSec, c.durationSec!);
        }
        tr.track.clips.push(c);
        tr.track.clips.sort((x, y) => x.startSec - y.startSec);
      }
      return doc;
    }
    case "trim": {
      const f = findItem(doc, op.id);
      assertUnlocked(f);
      const to = snap(op.toSec, fps);
      if (f.kind === "layer") {
        const l = f.item;
        if (op.side === "start") {
          if (to >= layerEnd(l) - EPS) throw new EditError("trim start must stay before the layer end");
          const delta = to - l.startSec;
          if (isMedia(l) && (l.trimStartSec ?? 0) + delta * (l.playbackRate ?? 1) < -EPS) throw new EditError("cannot trim before the start of the media");
          if (isMedia(l)) l.trimStartSec = r6(Math.max(0, (l.trimStartSec ?? 0) + delta * (l.playbackRate ?? 1)));
          l.durationSec = r6(l.durationSec - delta);
          shiftLayerInner(l, -delta, l.durationSec);
          l.startSec = to;
          if (op.ripple) shiftAfter(f.track, layerEnd(l), -delta, l.id);
        } else {
          if (to <= l.startSec + EPS) throw new EditError("trim end must stay after the layer start");
          const delta = to - layerEnd(l);
          l.durationSec = r6(to - l.startSec);
          shiftLayerInner(l, 0, l.durationSec);
          if (op.ripple) shiftAfter(f.track, to - delta, delta, l.id);
        }
      } else {
        const c = f.item;
        if (op.side === "start") {
          const delta = to - c.startSec;
          if ((c.trimStartSec ?? 0) + delta < -EPS) throw new EditError("cannot trim before the start of the audio");
          c.trimStartSec = r6(Math.max(0, (c.trimStartSec ?? 0) + delta * (c.playbackRate ?? 1)));
          if (c.durationSec !== undefined) c.durationSec = r6(c.durationSec - delta);
          c.startSec = to;
          if (op.ripple) shiftAfter(f.track, clipEnd(c), -delta, c.id);
        } else {
          if (to <= c.startSec + EPS) throw new EditError("trim end must stay after the clip start");
          const old = clipEnd(c);
          c.durationSec = r6(to - c.startSec);
          if (op.ripple && Number.isFinite(old)) shiftAfter(f.track, old, to - old, c.id);
        }
      }
      return doc;
    }
    case "split": {
      const at = snap(op.atSec, fps);
      const targets = op.ids ?? [...doc.tracks.filter((t) => !t.locked).flatMap((t) => t.layers.filter((l) => !l.locked).map((l) => l.id)), ...doc.audio.filter((a) => !a.locked).flatMap((a) => a.clips.map((c) => c.id!))];
      let n = 0;
      for (const tid of targets) {
        const f = findItem(doc, tid);
        assertUnlocked(f);
        if (f.kind === "layer") {
          const right = splitLayer(doc, f.item, at);
          if (right) (f.track.layers.splice(f.index + 1, 0, right), n++);
        } else {
          const right = splitClip(doc, f.item, at);
          if (right) (f.track.clips.splice(f.index + 1, 0, right), n++);
        }
      }
      if (op.ids && n === 0) throw new EditError(`Nothing to split at ${at}s`);
      return doc;
    }
    case "ripple_delete": {
      const ranges = [...(op.ranges ?? [])];
      if (op.ids?.length) {
        for (const tid of op.ids) {
          const f = findItem(doc, tid);
          assertUnlocked(f);
          // Deleting an item removes its time span on ITS track only, then closes the gap on that track.
          const s = f.item.startSec;
          const e = f.kind === "layer" ? layerEnd(f.item) : clipEnd(f.item);
          if (!Number.isFinite(e)) throw new EditError(`Clip "${tid}" has no duration`);
          rippleRanges(doc, [{ startSec: s, endSec: e }], [f.track.id]);
        }
      }
      if (ranges.length) rippleRanges(doc, ranges, op.trackIds);
      if (!ranges.length && !op.ids?.length) throw new EditError("ripple_delete needs ids or ranges");
      return doc;
    }
    case "delete": {
      for (const tid of op.ids) {
        const f = findItem(doc, tid);
        assertUnlocked(f);
        if (f.kind === "layer") f.track.layers.splice(f.index, 1);
        else f.track.clips.splice(f.index, 1);
      }
      return doc;
    }
    case "move": {
      const f = findItem(doc, op.id);
      assertUnlocked(f);
      const to = snap(op.toSec, fps);
      if (op.trackId && op.trackId !== f.track.id) {
        const dest = trackById(doc, op.trackId);
        if (dest.track.locked) throw new EditError(`Track "${op.trackId}" is locked`);
        if ((dest.kind === "visual") !== (f.kind === "layer")) throw new EditError("layers move between visual tracks, audio clips between audio tracks");
        if (f.kind === "layer") (f.track.layers.splice(f.index, 1), (dest.track as Track).layers.push(f.item));
        else (f.track.clips.splice(f.index, 1), (dest.track as AudioTrack).clips.push(f.item));
      }
      f.item.startSec = to;
      if (f.kind === "layer") doc.durationSec = Math.max(doc.durationSec, r6(layerEnd(f.item)));
      return doc;
    }
    case "duplicate": {
      const f = findItem(doc, op.id);
      const copy = clone(f.item);
      copy.id = newItemId(doc, f.item.id ?? "item");
      const end = f.kind === "layer" ? layerEnd(f.item) : clipEnd(f.item);
      copy.startSec = snap(op.toSec ?? (Number.isFinite(end) ? end : f.item.startSec), fps);
      if (f.kind === "layer") {
        f.track.layers.splice(f.index + 1, 0, copy as Layer);
        doc.durationSec = Math.max(doc.durationSec, r6(layerEnd(copy as Layer)));
      } else f.track.clips.splice(f.index + 1, 0, copy as AudioClip);
      return doc;
    }
    case "set_speed": {
      const f = findItem(doc, op.id);
      assertUnlocked(f);
      const old = f.item.playbackRate ?? 1;
      if (f.kind === "layer") {
        if (!isMedia(f.item)) throw new EditError("set_speed works on video layers and audio clips");
        const oldEnd = layerEnd(f.item);
        f.item.durationSec = snap((f.item.durationSec * old) / op.rate, fps);
        f.item.playbackRate = op.rate;
        if (op.ripple) shiftAfter(f.track, oldEnd, layerEnd(f.item) - oldEnd, f.item.id);
      } else {
        const oldEnd = clipEnd(f.item);
        if (f.item.durationSec !== undefined) f.item.durationSec = snap((f.item.durationSec * old) / op.rate, fps);
        f.item.playbackRate = op.rate;
        if (op.ripple && Number.isFinite(oldEnd)) shiftAfter(f.track, oldEnd, clipEnd(f.item) - oldEnd, f.item.id);
      }
      return doc;
    }
    case "add_transition": {
      const f = findItem(doc, op.id);
      if (f.kind === "clip") {
        // Audio: a transition is a fade.
        if (op.side !== "out") f.item.fadeInSec = op.durationSec;
        if (op.side !== "in") f.item.fadeOutSec = op.durationSec;
        return doc;
      }
      const preset = { type: op.type, durationSec: Math.min(op.durationSec, f.item.durationSec / 2) };
      if (op.side !== "out") f.item.enter = preset;
      if (op.side !== "in") f.item.exit = preset;
      return doc;
    }
    case "add_effect": {
      const f = findItem(doc, op.id);
      if (f.kind !== "layer") throw new EditError("effects apply to visual layers");
      const list = (f.item.effects ?? []).filter((e) => e.type !== op.effect.type);
      f.item.effects = [...list, op.effect];
      return doc;
    }
    case "keyframe": {
      const f = findItem(doc, op.id);
      if (f.kind !== "layer") throw new EditError("keyframes apply to visual layers");
      const t = snap(op.t, fps);
      const kf = (f.item.keyframes ??= {});
      const list = (kf[op.prop] ?? []).filter((k) => Math.abs(k.t - t) > 0.5 / fps);
      if (!op.remove) list.push({ t, v: op.v, ...(op.ease ? { ease: op.ease } : {}) });
      list.sort((a, b) => a.t - b.t);
      if (list.length) kf[op.prop] = list;
      else delete kf[op.prop];
      return doc;
    }
    case "reframe": {
      const sx = op.width / doc.width;
      const sy = op.height / doc.height;
      const s = Math.min(sx, sy);
      for (const t of doc.tracks)
        for (const l of t.layers) {
          if (!l.box) continue;
          // Keep each box's centre at the same relative position; scale its size uniformly so nothing stretches.
          const cx = (l.box.x + l.box.width / 2) * sx;
          const cy = (l.box.y + l.box.height / 2) * sy;
          const w = l.box.width * s;
          const h = l.box.height * s;
          l.box = { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), width: Math.round(w), height: Math.round(h) };
          if (l.props && typeof l.props.fontSize === "number") l.props = { ...l.props, fontSize: Math.round((l.props.fontSize as number) * s) };
        }
      doc.width = op.width;
      doc.height = op.height;
      return doc;
    }
    case "duck_music": {
      const t = doc.audio.find((a) => a.id === op.trackId);
      if (!t) throw new EditError(`No audio track "${op.trackId}"`);
      if (!doc.audio.some((a) => a.id === op.underTrackId)) throw new EditError(`No audio track "${op.underTrackId}"`);
      t.duckUnder = op.underTrackId;
      t.duckDb = op.db;
      return doc;
    }
    case "normalize_loudness":
      doc.loudnessLufs = op.targetLufs;
      return doc;
    case "apply_lut": {
      const targets = op.ids ?? doc.tracks.flatMap((t) => t.layers.filter((l) => l.type === "video" || l.type === "image").map((l) => l.id));
      for (const tid of targets) {
        const f = findItem(doc, tid);
        if (f.kind !== "layer") continue;
        if (op.name === null) delete f.item.lut;
        else f.item.lut = { name: op.name, intensity: op.intensity };
      }
      return doc;
    }
    case "add_captions": {
      const lines = op.lines.map((l) => ({ startSec: snap(l.startSec, fps), endSec: snap(l.endSec, fps), text: l.text })).sort((a, b) => a.startSec - b.startSec);
      if (op.layerId) {
        const f = findItem(doc, op.layerId);
        if (f.kind !== "layer" || f.item.type !== "caption") throw new EditError(`"${op.layerId}" is not a caption layer`);
        f.item.props = { ...f.item.props, ...op.props, lines: lines.map((l) => ({ ...l, startSec: r6(l.startSec - f.item.startSec), endSec: r6(l.endSec - f.item.startSec) })) };
        return doc;
      }
      let track = op.trackId ? doc.tracks.find((t) => t.id === op.trackId) : doc.tracks.find((t) => t.id === "captions");
      if (!track) {
        track = { id: op.trackId ?? "captions", name: "Captions", layers: [] };
        doc.tracks.push(track);
      }
      const h = Math.round(doc.height * 0.12);
      track.layers.push({
        id: newItemId(doc, "captions"),
        name: "Captions",
        type: "caption",
        startSec: 0,
        durationSec: doc.durationSec,
        box: { x: Math.round(doc.width * 0.08), y: Math.round(doc.height * 0.82), width: Math.round(doc.width * 0.84), height: h },
        props: { fontSize: Math.round(doc.height / 27), ...op.props, lines },
      });
      return doc;
    }
    case "replace_clip": {
      const f = findItem(doc, op.id);
      assertUnlocked(f);
      // Same place and length on the timeline; the new media plays from its start.
      f.item.src = op.src;
      delete f.item.trimStartSec;
      if (op.durationSec !== undefined && f.kind === "clip") f.item.durationSec = snap(op.durationSec, fps);
      return doc;
    }
    case "mark": {
      const list = doc.markers ?? [];
      if (op.remove) {
        doc.markers = list.filter((m) => (op.markerId ? m.id !== op.markerId : Math.abs(m.atSec - op.atSec) > 0.5 / fps));
        return doc;
      }
      let n = list.length + 1;
      while (list.some((m) => m.id === `m${n}`)) n++;
      doc.markers = [...list, { id: `m${n}`, atSec: snap(op.atSec, fps), label: op.label, ...(op.color ? { color: op.color } : {}) }].sort((a, b) => a.atSec - b.atSec);
      return doc;
    }
    case "update": {
      const f = findItem(doc, op.id);
      if (f.kind === "layer" && f.item.locked && !("locked" in op.patch)) throw new EditError(`Layer "${op.id}" is locked`);
      if ("id" in op.patch) throw new EditError("update cannot change an id");
      deepMergeProps(f.item as unknown as Record<string, unknown>, op.patch);
      if (f.kind === "layer") snapLayer(f.item, fps);
      else snapClip(f.item, fps);
      return doc;
    }
    case "track_update": {
      const tr = trackById(doc, op.trackId);
      if ("id" in op.patch || "layers" in op.patch || "clips" in op.patch) throw new EditError("track_update changes track settings only");
      Object.assign(tr.track, op.patch);
      for (const [k, v] of Object.entries(op.patch)) if (v === null) delete (tr.track as Record<string, unknown>)[k];
      return doc;
    }
    case "add_track": {
      const ids = new Set([...doc.tracks.map((t) => t.id), ...doc.audio.map((a) => a.id)]);
      let tid = op.trackId ?? (op.kind === "visual" ? "track" : op.kind);
      if (ids.has(tid)) {
        let n = 2;
        while (ids.has(`${tid}-${n}`)) n++;
        tid = `${tid}-${n}`;
      }
      if (op.kind === "visual") {
        const t: Track = { id: tid, name: op.name ?? "", layers: [] };
        doc.tracks.splice(op.index ?? doc.tracks.length, 0, t);
      } else doc.audio.splice(op.index ?? doc.audio.length, 0, { id: tid, kind: op.kind, ...(op.name ? { name: op.name } : {}), clips: [] });
      return doc;
    }
    case "reorder_track": {
      const vi = doc.tracks.findIndex((t) => t.id === op.trackId);
      const list: Array<Track | AudioTrack> = vi >= 0 ? doc.tracks : doc.audio;
      const i = list.findIndex((t) => t.id === op.trackId);
      if (i < 0) throw new EditError(`No track with id "${op.trackId}"`);
      const [t] = list.splice(i, 1);
      list.splice(Math.min(op.toIndex, list.length), 0, t!);
      return doc;
    }
    case "set_fps": {
      doc.fps = op.fps;
      for (const t of doc.tracks) for (const l of t.layers) snapLayer(l, op.fps);
      for (const a of doc.audio) for (const c of a.clips) snapClip(c, op.fps);
      for (const m of doc.markers ?? []) m.atSec = snap(m.atSec, op.fps);
      doc.durationSec = Math.max(1 / op.fps, snap(doc.durationSec, op.fps));
      return doc;
    }
    case "set_duration":
      doc.durationSec = Math.max(1 / fps, snap(op.durationSec, fps));
      return doc;
    case "set_background":
      doc.background = op.color;
      return doc;
  }
};

/* ------------------------------------------------------------------ diff */

export type EditChange = { id: string; kind: "added" | "removed" | "changed"; fields?: string[] };
export type EditDiff = { summary: string; durationDeltaSec: number; changes: EditChange[] };

const itemMap = (doc: CompositionDoc) => {
  const m = new Map<string, Record<string, unknown>>();
  for (const t of doc.tracks) for (const l of t.layers) m.set(l.id, { ...l, __track: t.id });
  for (const a of doc.audio) for (const c of a.clips) if (c.id) m.set(c.id, { ...c, __track: a.id });
  return m;
};

export const diffDocs = (before: CompositionDoc, after: CompositionDoc): EditChange[] => {
  const a = itemMap(ensureClipIds(clone(before)));
  const b = itemMap(after);
  const out: EditChange[] = [];
  for (const [k, v] of b) {
    const old = a.get(k);
    if (!old) out.push({ id: k, kind: "added" });
    else {
      const fields = [...new Set([...Object.keys(old), ...Object.keys(v)])].filter((f) => JSON.stringify(old[f]) !== JSON.stringify(v[f])).map((f) => (f === "__track" ? "track" : f));
      if (fields.length) out.push({ id: k, kind: "changed", fields });
    }
  }
  for (const k of a.keys()) if (!b.has(k)) out.push({ id: k, kind: "removed" });
  const docFields = ["width", "height", "fps", "durationSec", "loudnessLufs", "markers", "background"].filter((f) => JSON.stringify((before as Record<string, unknown>)[f]) !== JSON.stringify((after as Record<string, unknown>)[f]));
  const trackFields = JSON.stringify([before.tracks.map(({ layers: _l, ...t }) => t), before.audio.map(({ clips: _c, ...t }) => t)]) !== JSON.stringify([after.tracks.map(({ layers: _l, ...t }) => t), after.audio.map(({ clips: _c, ...t }) => t)]);
  if (docFields.length || trackFields) out.push({ id: "(doc)", kind: "changed", fields: [...docFields, ...(trackFields ? ["tracks"] : [])] });
  return out;
};

const fmtDelta = (d: number) => (Math.abs(d) < 0.0005 ? "" : `, ${d < 0 ? "−" : "+"}${Math.abs(d).toFixed(1)} s`);

export const describeOp = (op: EditOp): string => {
  switch (op.op) {
    case "insert": return `Insert ${op.layer?.name || op.layer?.id || op.clip?.id || "clip"}${op.ripple ? " (ripple)" : ""}`;
    case "overwrite": return `Overwrite with ${op.layer?.name || op.layer?.id || op.clip?.id || "clip"}`;
    case "trim": return `Trim ${op.side} of ${op.id}`;
    case "split": return `Split at ${op.atSec.toFixed(2)} s`;
    case "ripple_delete": {
      const n = (op.ranges?.length ?? 0) + (op.ids?.length ?? 0);
      return `Ripple delete ${n} ${n === 1 ? "range" : "ranges"}`;
    }
    case "delete": return `Delete ${op.ids.length === 1 ? op.ids[0] : `${op.ids.length} items`}`;
    case "move": return `Move ${op.id} to ${op.toSec.toFixed(2)} s`;
    case "duplicate": return `Duplicate ${op.id}`;
    case "set_speed": return `Speed ${op.rate}× on ${op.id}`;
    case "add_transition": return `${op.type} transition on ${op.id}`;
    case "add_effect": return `${op.effect.type} effect on ${op.id}`;
    case "keyframe": return `${op.remove ? "Remove" : "Set"} ${op.prop} keyframe on ${op.id}`;
    case "reframe": return `Reframe to ${op.width}×${op.height}`;
    case "duck_music": return `Duck ${op.trackId} under ${op.underTrackId} (${op.db} dB)`;
    case "normalize_loudness": return `Loudness target ${op.targetLufs} LUFS`;
    case "apply_lut": return op.name ? `Look "${op.name}"` : "Remove look";
    case "add_captions": return `Captions (${op.lines.length} lines)`;
    case "replace_clip": return `Replace media of ${op.id}`;
    case "mark": return op.remove ? "Remove marker" : `Marker "${op.label}"`;
    case "update": return `Edit ${op.id} (${Object.keys(op.patch).join(", ")})`;
    case "track_update": return `Track ${op.trackId} (${Object.keys(op.patch).join(", ")})`;
    case "add_track": return `New ${op.kind} track`;
    case "reorder_track": return `Reorder track ${op.trackId}`;
    case "set_fps": return `Frame rate ${op.fps} fps`;
    case "set_duration": return `Duration ${op.durationSec} s`;
    case "set_background": return `Background ${op.color}`;
  }
};

const summarize = (ops: EditOp[]): string => {
  if (ops.length === 1) return describeOp(ops[0]!);
  const kinds = [...new Set(ops.map((o) => o.op))];
  if (kinds.length === 1) {
    const k = kinds[0]!;
    if (k === "ripple_delete") return describeOp({ op: "ripple_delete", ranges: ops.flatMap((o) => (o as Extract<EditOp, { op: "ripple_delete" }>).ranges ?? []), ids: ops.flatMap((o) => (o as Extract<EditOp, { op: "ripple_delete" }>).ids ?? []) });
    return `${ops.length}× ${describeOp(ops[0]!).split(" ")[0]}`;
  }
  return ops.map(describeOp).slice(0, 3).join("; ") + (ops.length > 3 ? `; +${ops.length - 3} more` : "");
};

/**
 * Apply edit ops in order. Throws EditError (with the failing op index) when an op is invalid or the
 * result is not a valid composition. `summary` overrides the generated description.
 */
export const applyOps = (doc: CompositionDoc, rawOps: unknown[], summary?: string): { doc: CompositionDoc; diff: EditDiff } => {
  let cur = ensureClipIds(clone(doc));
  const ops: EditOp[] = [];
  rawOps.forEach((raw, i) => {
    const p = EditOpSchema.safeParse(raw);
    if (!p.success) throw new EditError(`op ${i}: ${p.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`);
    try {
      cur = applyOp(cur, p.data);
    } catch (e) {
      throw new EditError(`op ${i} (${p.data.op}): ${(e as Error).message}`);
    }
    ops.push(p.data);
  });
  const v = validateComposition(cur);
  if (!v.ok) throw new EditError(`The edit would make the composition invalid:\n${v.errors.join("\n")}`);
  const durationDeltaSec = r6(v.doc.durationSec - doc.durationSec);
  return { doc: v.doc, diff: { summary: (summary ?? summarize(ops)) + fmtDelta(durationDeltaSec), durationDeltaSec, changes: diffDocs(doc, v.doc) } };
};

/**
 * Audio clips without `durationSec` cannot be ducked or faded out. Fill it from the source length (minus the trim,
 * divided by the playback rate). `lengthOf` maps "asset:<path>" to seconds. Returns how many clips were filled.
 */
export const fillAudioDurations = (doc: CompositionDoc, lengthOf: (src: string) => number | undefined): number => {
  let n = 0;
  for (const t of doc.audio)
    for (const c of t.clips) {
      if (c.durationSec !== undefined || !c.src) continue;
      const len = lengthOf(c.src);
      if (!len) continue;
      const d = (len - (c.trimStartSec ?? 0)) / (c.playbackRate ?? 1);
      if (d > 0) {
        c.durationSec = snap(Math.min(d, doc.durationSec - c.startSec), doc.fps);
        n++;
      }
    }
  return n;
};