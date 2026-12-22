/** Render tiers (master prompt §17.1). draft/social render in one pass; hd_pro and up render in parallel chunks. */

export type RenderTierId = "draft" | "social" | "hd_pro" | "uhd" | "uhd_hfr";

export type RenderTier = {
  id: RenderTierId;
  label: string;
  /** Output long edge in pixels. The composition is scaled to fit. */
  longEdge: number;
  /** Frame rates allowed for this tier; the doc fps must be one of them. */
  fps: number[];
  codec: "h264" | "h265" | "prores";
  crf?: number;
  /** 10-bit 4:2:0 (H.265 Main10) for the masters. */
  tenBit?: boolean;
  /** Render as parallel frame-range chunks (muted), audio once, lossless concat. */
  chunked?: boolean;
  audioBitrate: string;
  /** Integrated loudness target (LUFS) applied after render. Social platforms play around -14. */
  loudnessLufs: number;
  available: boolean;
};

export const RENDER_TIERS: Record<RenderTierId, RenderTier> = {
  draft: { id: "draft", label: "Draft 540p", longEdge: 960, fps: [24, 25, 30, 60, 120], codec: "h264", crf: 28, audioBitrate: "128k", loudnessLufs: -16, available: true },
  social: { id: "social", label: "Social 1080p", longEdge: 1920, fps: [24, 25, 30, 50, 60], codec: "h264", crf: 18, audioBitrate: "320k", loudnessLufs: -14, available: true },
  hd_pro: { id: "hd_pro", label: "HD Pro 1440p", longEdge: 2560, fps: [24, 25, 30, 50, 60], codec: "h264", crf: 16, audioBitrate: "320k", loudnessLufs: -14, available: true, chunked: true },
  uhd: { id: "uhd", label: "UHD 4K", longEdge: 3840, fps: [24, 25, 30, 50, 60], codec: "h265", crf: 18, tenBit: true, audioBitrate: "320k", loudnessLufs: -16, available: true, chunked: true },
  uhd_hfr: { id: "uhd_hfr", label: "UHD 4K 120 fps", longEdge: 3840, fps: [120], codec: "h265", crf: 18, tenBit: true, audioBitrate: "320k", loudnessLufs: -16, available: true, chunked: true },
};

/** Scale factor that maps the design size to the tier's output size. */
export const tierScale = (tier: RenderTier, width: number, height: number): number =>
  tier.longEdge / Math.max(width, height);

/**
 * Output fps: draft is capped at 30 to stay fast; a tier with a fixed rate (uhd_hfr = 120) always uses it;
 * otherwise the doc fps. Timing is in seconds in the composition, so any fps gives the same timing.
 */
export const tierFps = (tier: RenderTier, docFps: number): number => {
  if (tier.id === "draft") return Math.min(docFps, 30);
  if (tier.fps.length === 1) return tier.fps[0]!;
  return tier.fps.includes(docFps) ? docFps : Math.max(...tier.fps.filter((f) => f <= docFps), tier.fps[0]!);
};
