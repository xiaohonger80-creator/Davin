import { and, desc, eq, getDb, tables } from "@kvaos/db";
import { RENDER_TIERS, tierFps, tierScale, type CompositionDoc, type RenderTierId } from "@kvaos/shared";

/**
 * render_plan(tier): time, storage and cost of a render, from measured past render speeds (master prompt §17.3:
 * "Davin shows the estimate from past render speeds, not a guess"). Model per tier:
 *   seconds = overhead + rate × work,   work = frames × output megapixels
 * fitted by least squares on the last renders of that tier (≥ 3), or rate-only with a fixed overhead (1–2),
 * or a starting value measured on the build machine (0, flagged as uncalibrated).
 */

export type RenderSample = { frames: number; megapixels: number; seconds: number };
export type RenderPlan = {
  tier: RenderTierId;
  label: string;
  width: number;
  height: number;
  fps: number;
  frames: number;
  durationSec: number;
  codec: string;
  estimatedSeconds: number;
  /** Range shown to the user (±30 % until calibrated with 5 renders). */
  rangeSeconds: [number, number];
  storageBytes: number;
  credits: number;
  basis: { samples: number; calibrated: boolean; secondsPerMegapixelFrame: number; overheadSec: number };
  notes: string[];
};

/** Starting points measured on the build machine (Ryzen-class 20 threads, RTX 3050): seconds per megapixel-frame. */
const DEFAULT_RATE: Record<RenderTierId, number> = { draft: 0.02, social: 0.025, hd_pro: 0.03, uhd: 0.065, uhd_hfr: 0.065 };
const DEFAULT_OVERHEAD = 10;
/** Typical video bitrates (Mbit/s) for the storage estimate. */
const MBPS: Record<RenderTierId, number> = { draft: 2, social: 12, hd_pro: 24, uhd: 45, uhd_hfr: 110 };
const PRORES_HQ_4K_MBPS_PER_FPS = 29.5; // ≈ 885 Mbit/s at 30 fps, 3.5 Gbit/s at 120 fps
/** Self-hosted rendering uses no provider credits; a cloud backend would set a price per render-minute here. */
const CREDITS_PER_RENDER_MINUTE: Record<RenderTierId, number> = { draft: 0, social: 0, hd_pro: 0, uhd: 0, uhd_hfr: 0 };

export const fitRenderModel = (samples: RenderSample[], fallbackRate: number): { rate: number; overhead: number } => {
  const s = samples.filter((x) => x.seconds > 0 && x.frames > 0);
  if (s.length >= 3) {
    const xs = s.map((x) => x.frames * x.megapixels);
    const ys = s.map((x) => x.seconds);
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
    if (sxx > 0) {
      const rate = xs.reduce((a, x, i) => a + (x - mx) * (ys[i]! - my), 0) / sxx;
      const overhead = my - rate * mx;
      if (rate > 0 && overhead >= 0) return { rate, overhead };
      if (rate > 0) return { rate: my / mx, overhead: 0 };
    }
  }
  if (s.length) {
    const rates = s.map((x) => Math.max(0, x.seconds - DEFAULT_OVERHEAD) / (x.frames * x.megapixels)).sort((a, b) => a - b);
    const mid = rates.length / 2;
    const median = rates.length % 2 ? rates[Math.floor(mid)]! : (rates[mid - 1]! + rates[mid]!) / 2;
    return { rate: median || fallbackRate, overhead: DEFAULT_OVERHEAD };
  }
  return { rate: fallbackRate, overhead: DEFAULT_OVERHEAD };
};

/** Past finished renders of a tier (any project on this server: speed depends on the machine). */
export const renderSamples = async (tier: RenderTierId, limit = 12): Promise<RenderSample[]> => {
  const rows = await (await getDb())
    .select({ seconds: tables.renders.seconds, probe: tables.renders.probe, meta: tables.renders.meta })
    .from(tables.renders)
    .where(and(eq(tables.renders.tier, tier), eq(tables.renders.status, "done")))
    .orderBy(desc(tables.renders.finishedAt))
    .limit(limit);
  return rows.flatMap((r) => {
    const p = r.probe as { durationSec?: number; video?: { width: number; height: number; fps: number } } | null;
    const frames = (r.meta as { frames?: number } | null)?.frames ?? Math.round((p?.durationSec ?? 0) * (p?.video?.fps ?? 0));
    if (!p?.video || !r.seconds || !frames) return [];
    return [{ frames, megapixels: (p.video.width * p.video.height) / 1e6, seconds: r.seconds }];
  });
};

export const renderPlan = async (doc: Pick<CompositionDoc, "width" | "height" | "fps" | "durationSec">, tierId: RenderTierId, o: { prores?: boolean; samples?: RenderSample[] } = {}): Promise<RenderPlan> => {
  const tier = RENDER_TIERS[tierId];
  const fps = tierFps(tier, doc.fps);
  const scale = tierScale(tier, doc.width, doc.height);
  const width = Math.round(doc.width * scale);
  const height = Math.round(doc.height * scale);
  const frames = Math.ceil(doc.durationSec * fps);
  const megapixels = (width * height) / 1e6;
  const samples = o.samples ?? (await renderSamples(tierId));
  const { rate, overhead } = fitRenderModel(samples, DEFAULT_RATE[tierId]);
  const estimatedSeconds = Math.round(overhead + rate * frames * megapixels);
  const calibrated = samples.length >= 5;
  const spread = calibrated ? 0.15 : 0.3;
  const prores = o.prores === true && tierId === "uhd_hfr";
  const mbps = prores ? PRORES_HQ_4K_MBPS_PER_FPS * fps * (megapixels / 8.29) : MBPS[tierId];
  const storageBytes = Math.round((((mbps * 1e6) / 8) + 320_000 / 8) * doc.durationSec);
  const notes: string[] = [];
  if (!calibrated) notes.push(`Estimate from ${samples.length} past ${tierId} render(s); it gets more exact after 5.`);
  if (fps !== doc.fps) notes.push(`Rendered at ${fps} fps (design ${doc.fps} fps): timing stays the same; AI clips below ${fps} fps should be prepared (prepare_media) or their frames are held.`);
  if (tierId.startsWith("uhd")) notes.push("4K comes from scale ×2 of the 1920×1080 design: text and graphics stay sharp; AI video should be upscaled first (prepare_media).");
  if (prores) notes.push("ProRes 422 HQ master: very large files, meant for editing, not for upload.");
  return {
    tier: tierId,
    label: tier.label,
    width,
    height,
    fps,
    frames,
    durationSec: doc.durationSec,
    codec: prores ? "ProRes 422 HQ (MOV)" : tier.tenBit ? "H.265 Main10 (MP4)" : tier.codec === "h265" ? "H.265 (MP4)" : "H.264 (MP4)",
    estimatedSeconds,
    rangeSeconds: [Math.round(estimatedSeconds * (1 - spread)), Math.round(estimatedSeconds * (1 + spread))],
    storageBytes,
    credits: Math.ceil((estimatedSeconds / 60) * CREDITS_PER_RENDER_MINUTE[tierId]),
    basis: { samples: samples.length, calibrated, secondsPerMegapixelFrame: Math.round(rate * 1e5) / 1e5, overheadSec: Math.round(overhead * 10) / 10 },
    notes,
  };
};

export const formatDuration = (s: number) => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
export const formatBytes = (b: number) => (b < 1e6 ? `${Math.round(b / 1e3)} KB` : b < 1e9 ? `${Math.round(b / 1e6)} MB` : `${(b / 1e9).toFixed(1)} GB`);
