import { z } from "zod";

/** Composition JSON: the single source of truth for a video (master prompt §16.2). */

export const EasingSchema = z.enum(["linear", "easeIn", "easeOut", "easeInOut"]);

export const AnimPresetSchema = z.object({
  type: z.enum(["none", "fade", "slideUp", "slideDown", "slideLeft", "slideRight", "pop", "wipe"]),
  durationSec: z.number().positive().default(0.5),
});
export type AnimPreset = z.infer<typeof AnimPresetSchema>;

export const KeyframeSchema = z.object({
  t: z.number().min(0),
  v: z.number(),
  ease: EasingSchema.optional(),
});

export const TransformSchema = z.object({
  x: z.number().default(0),
  y: z.number().default(0),
  scale: z.number().default(1),
  rotate: z.number().default(0),
  opacity: z.number().min(0).max(1).default(1),
});
export type Transform = z.infer<typeof TransformSchema>;

/** Box in design pixels (top-left origin). Omit for a full-frame layer. */
export const BoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
});
export type Box = z.infer<typeof BoxSchema>;

export const EffectSchema = z.object({
  type: z.enum(["blur", "brightness", "contrast", "saturate", "grayscale", "sepia", "hue", "invert"]),
  value: z.number(),
});
export type Effect = z.infer<typeof EffectSchema>;

export const LUT_NAMES = ["warm", "cool", "teal_orange", "bw", "vintage", "vivid", "film"] as const;
export const LutSchema = z.object({ name: z.enum(LUT_NAMES), intensity: z.number().min(0).max(1).default(1) });

export const LayerTypeSchema = z.enum([
  "video",
  "image",
  "text",
  "caption",
  "shape",
  "gradient",
  "code",
]);
export type LayerType = z.infer<typeof LayerTypeSchema>;

export const LayerSchema = z.object({
  id: z.string().min(1),
  name: z.string().default(""),
  type: LayerTypeSchema,
  startSec: z.number().min(0),
  durationSec: z.number().positive(),
  /** Asset URL or id for media layers. */
  src: z.string().optional(),
  trimStartSec: z.number().min(0).optional(),
  playbackRate: z.number().positive().optional(),
  /** Volume for the audio inside video layers (0..1). */
  volume: z.number().min(0).max(1).optional(),
  fit: z.enum(["cover", "contain", "fill"]).optional(),
  box: BoxSchema.optional(),
  transform: TransformSchema.partial().optional(),
  keyframes: z
    .record(z.enum(["x", "y", "scale", "rotate", "opacity"]), z.array(KeyframeSchema))
    .optional(),
  enter: AnimPresetSchema.optional(),
  exit: AnimPresetSchema.optional(),
  blendMode: z.string().optional(),
  /** Visual effects applied in order (CSS filters). */
  effects: z.array(EffectSchema).optional(),
  /** Colour look ("LUT"): a named grade with an intensity 0..1. */
  lut: LutSchema.optional(),
  /** Editor-only: hide, lock, colour label. */
  hidden: z.boolean().optional(),
  locked: z.boolean().optional(),
  label: z.string().optional(),
  /** For type "code": "builtin:<Name>" or "layers/<file>.tsx". */
  component: z.string().optional(),
  props: z.record(z.string(), z.unknown()).optional(),
});
export type Layer = z.infer<typeof LayerSchema>;

export const TrackSchema = z.object({
  id: z.string().min(1),
  name: z.string().default(""),
  hidden: z.boolean().optional(),
  locked: z.boolean().optional(),
  solo: z.boolean().optional(),
  label: z.string().optional(),
  layers: z.array(LayerSchema),
});
export type Track = z.infer<typeof TrackSchema>;

export const AudioClipSchema = z.object({
  /** Stable id for editing (edit ops assign one when missing). */
  id: z.string().optional(),
  src: z.string(),
  startSec: z.number().min(0),
  trimStartSec: z.number().min(0).optional(),
  durationSec: z.number().positive().optional(),
  gainDb: z.number().optional(),
  fadeInSec: z.number().min(0).optional(),
  fadeOutSec: z.number().min(0).optional(),
  playbackRate: z.number().positive().optional(),
});
export type AudioClip = z.infer<typeof AudioClipSchema>;

export const AudioTrackSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["voice", "music", "sfx", "original"]),
  name: z.string().optional(),
  muted: z.boolean().optional(),
  solo: z.boolean().optional(),
  locked: z.boolean().optional(),
  gainDb: z.number().optional(),
  clips: z.array(AudioClipSchema),
  /** Duck this track while clips of the named track id are playing. */
  duckUnder: z.string().optional(),
  duckDb: z.number().optional(),
});
export type AudioTrack = z.infer<typeof AudioTrackSchema>;

export const MarkerSchema = z.object({ id: z.string(), atSec: z.number().min(0), label: z.string().default(""), color: z.string().optional() });
export type Marker = z.infer<typeof MarkerSchema>;

/**
 * A CSS colour a person or Davin may pick: #rgb/#rgba/#rrggbb/#rrggbbaa, rgb()/rgba()/hsl()/hsla() with plain numbers,
 * a named colour, or "transparent". Nothing else, so a colour value can never carry other CSS (url(), ";", …).
 */
export const CSS_COLOR = /^(#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|(rgb|rgba|hsl|hsla)\(\s*[-\d.%]+(\s*[,\s/]\s*[-\d.%]+){2,3}\s*\)|[a-z]{3,24})$/i;
export const CssColor = z.string().trim().max(60).regex(CSS_COLOR, "not a colour (use #RRGGBB, rgba(…) or a colour name)");
export const isCssColor = (v: unknown): v is string => typeof v === "string" && v.length <= 60 && CSS_COLOR.test(v.trim());

export const CompositionDocSchema = z.object({
  id: z.string().min(1),
  version: z.number().int().min(1).default(1),
  title: z.string().default(""),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.number().int().positive().max(240),
  durationSec: z.number().positive(),
  background: z.string().optional(),
  tracks: z.array(TrackSchema),
  audio: z.array(AudioTrackSchema).default([]),
  fonts: z.array(z.string()).default([]),
  evidence: z.array(z.string()).optional(),
  markers: z.array(MarkerSchema).optional(),
  /** Overrides the render tier's loudness target (LUFS). */
  loudnessLufs: z.number().min(-40).max(-5).optional(),
});
export type CompositionDoc = z.infer<typeof CompositionDocSchema>;

const DOC_ORDER = ["id", "version", "title", "width", "height", "fps", "durationSec", "background", "loudnessLufs", "fonts", "evidence", "markers", "tracks", "audio"];
const TRACK_ORDER = ["id", "name", "hidden", "locked", "layers"];
const LAYER_ORDER = ["id", "name", "type", "component", "src", "startSec", "durationSec", "trimStartSec", "playbackRate", "volume", "fit", "box", "transform", "keyframes", "enter", "exit", "blendMode", "props"];
const AUDIO_ORDER = ["id", "kind", "muted", "gainDb", "duckUnder", "duckDb", "clips"];
const CLIP_ORDER = ["id", "src", "startSec", "trimStartSec", "durationSec", "gainDb", "fadeInSec", "fadeOutSec"];
const BOX_ORDER = ["x", "y", "width", "height"];

const ordered = <T extends object>(obj: T, order: string[]): T => {
  const src = obj as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of order) if (k in src) out[k] = src[k];
  for (const k of Object.keys(src)) if (!(k in out)) out[k] = src[k];
  return out as T;
};

/** Stable, human-friendly key order for editing (Postgres jsonb does not keep key order). */
export const orderCompositionKeys = (doc: CompositionDoc): CompositionDoc => {
  const d = ordered(doc, DOC_ORDER);
  return {
    ...d,
    tracks: (d.tracks ?? []).map((t) => ({
      ...ordered(t, TRACK_ORDER),
      layers: t.layers.map((l) => {
        const o = ordered(l, LAYER_ORDER);
        return o.box ? { ...o, box: ordered(o.box, BOX_ORDER) } : o;
      }),
    })),
    audio: (d.audio ?? []).map((a) => ({ ...ordered(a, AUDIO_ORDER), clips: a.clips.map((c) => ordered(c, CLIP_ORDER)) })),
  };
};

/** Parse with friendly error lines like "tracks.0.layers.2.startSec: Expected number". */
export const validateComposition = (
  input: unknown,
): { ok: true; doc: CompositionDoc } | { ok: false; errors: string[] } => {
  const r = CompositionDocSchema.safeParse(input);
  if (r.success) {
    const problems = semanticChecks(r.data);
    if (problems.length) return { ok: false, errors: problems };
    return { ok: true, doc: r.data };
  }
  return {
    ok: false,
    errors: r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
  };
};

const semanticChecks = (doc: CompositionDoc): string[] => {
  const errors: string[] = [];
  const ids = new Set<string>();
  doc.tracks.forEach((t, ti) =>
    t.layers.forEach((l, li) => {
      if (ids.has(l.id)) errors.push(`tracks.${ti}.layers.${li}.id: duplicate layer id "${l.id}"`);
      ids.add(l.id);
      if ((l.type === "video" || l.type === "image") && !l.src)
        errors.push(`tracks.${ti}.layers.${li}.src: required for ${l.type} layers`);
      if (l.type === "code" && !l.component)
        errors.push(`tracks.${ti}.layers.${li}.component: required for code layers`);
    }),
  );
  const trackIds = new Set(doc.audio.map((a) => a.id));
  doc.audio.forEach((a, ai) => {
    if (a.duckUnder && !trackIds.has(a.duckUnder))
      errors.push(`audio.${ai}.duckUnder: no audio track with id "${a.duckUnder}"`);
  });
  return errors;
};
