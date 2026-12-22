import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, getDb, newId, tables } from "@kvaos/db";
import type { CompositionDoc } from "@kvaos/shared";
import { assetsDir } from "../project";

/**
 * prepare_media (master prompt §17.2): conform source clips before a 4K / 120 fps render so it never stretches
 * or stutters. Every result is cached by (asset hash, operation, fps, size).
 *   - video below the output size → upscaled (Lanczos; an AI upscaler can be plugged in through `deps.upscale`)
 *   - video below the output fps → motion-interpolated ("interpolate") or left for frame hold ("hold"), per clip
 *   - variable frame rate → constant fps
 *   - audio → 48 kHz / 24-bit WAV
 *   - images smaller than the frame they fill → upscaled; small overlays are kept
 */

export type FpsMode = "interpolate" | "hold";
export type PrepareTarget = { width: number; height: number; fps: number };
export type PreparedItem = { src: string; out: string; ops: string[]; fpsMode?: FpsMode; cached: boolean; layerIds: string[] };
export type PrepareDeps = { upscale?: (input: string, output: string, target: PrepareTarget) => Promise<boolean> };

const run = (cmd: string, args: string[]) =>
  new Promise<string>((ok, fail) => execFile(cmd, args, { maxBuffer: 50e6 }, (e, out, err) => (e ? fail(new Error(`${cmd}: ${String(err).slice(-400) || e.message}`)) : ok(String(out)))));

export const fileHash = (file: string) =>
  new Promise<string>((ok, fail) => {
    const h = createHash("sha256");
    createReadStream(file).on("data", (c) => h.update(c)).on("error", fail).on("end", () => ok(h.digest("hex")));
  });

type Probe = { width?: number; height?: number; fps?: number; vfr: boolean; audio: boolean; video: boolean; sampleRate?: number; bits?: number; image: boolean };
export const probeSource = async (file: string): Promise<Probe> => {
  const j = JSON.parse(await run("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file])) as {
    streams: { codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate?: string; avg_frame_rate?: string; sample_rate?: string; bits_per_raw_sample?: string; bits_per_sample?: number; nb_frames?: string }[];
    format: { format_name?: string; duration?: string };
  };
  const r = (s?: string) => {
    const [a, b] = (s ?? "0/1").split("/").map(Number);
    return b ? a! / b : a!;
  };
  const v = j.streams.find((s) => s.codec_type === "video");
  const a = j.streams.find((s) => s.codec_type === "audio");
  const image = !!v && (/image2|png_pipe|jpeg_pipe|webp_pipe/.test(j.format.format_name ?? "") || ["png", "mjpeg", "webp"].includes(v.codec_name));
  const rf = r(v?.r_frame_rate), af = r(v?.avg_frame_rate);
  return {
    video: !!v && !image,
    image,
    width: v?.width,
    height: v?.height,
    fps: af || rf,
    vfr: !!v && !image && rf > 0 && af > 0 && Math.abs(rf - af) / rf > 0.01,
    audio: !!a,
    sampleRate: a?.sample_rate ? Number(a.sample_rate) : undefined,
    bits: a ? Number(a.bits_per_raw_sample || a.bits_per_sample || 16) : undefined,
  };
};

/** Pixel size a layer fills on the output frame (full frame unless it has a box). */
const layerOutputSize = (doc: CompositionDoc, layer: CompositionDoc["tracks"][number]["layers"][number], t: PrepareTarget) => {
  const sx = t.width / doc.width, sy = t.height / doc.height;
  const b = layer.box;
  return b ? { width: Math.round(b.width * sx), height: Math.round(b.height * sy) } : { width: t.width, height: t.height };
};

/** Default per-clip choice: interpolate short clips with motion (AI shots), hold frames for long footage or 24 fps "cinematic" sources. */
export const chooseFpsMode = (srcFps: number, targetFps: number, durationSec: number): FpsMode =>
  srcFps >= targetFps ? "hold" : srcFps <= 24.5 ? "hold" : durationSec <= 20 ? "interpolate" : "hold";

export const prepareMedia = async (
  projectId: string,
  doc: CompositionDoc,
  target: PrepareTarget,
  o: { fpsModes?: Record<string, FpsMode>; deps?: PrepareDeps } = {},
): Promise<{ doc: CompositionDoc; items: PreparedItem[] }> => {
  const db = await getDb();
  const root = assetsDir(projectId);
  const outDir = join(root, "prepared");
  await mkdir(outDir, { recursive: true });
  const bySrc = new Map<string, { layerIds: string[]; need: { width: number; height: number }; durationSec: number }>();
  for (const t of doc.tracks)
    for (const l of t.layers) {
      if ((l.type !== "video" && l.type !== "image") || !l.src?.startsWith("asset:") || l.src.startsWith("asset:prepared/")) continue;
      const need = layerOutputSize(doc, l, target);
      const e = bySrc.get(l.src) ?? { layerIds: [], need: { width: 0, height: 0 }, durationSec: 0 };
      e.layerIds.push(l.id);
      e.need = { width: Math.max(e.need.width, need.width), height: Math.max(e.need.height, need.height) };
      e.durationSec = Math.max(e.durationSec, l.durationSec);
      bySrc.set(l.src, e);
    }
  for (const a of doc.audio) for (const c of a.clips) if (c.src.startsWith("asset:") && !c.src.startsWith("asset:prepared/") && !bySrc.has(c.src)) bySrc.set(c.src, { layerIds: [], need: { width: 0, height: 0 }, durationSec: c.durationSec ?? 0 });

  const items: PreparedItem[] = [];
  const replace = new Map<string, string>();
  for (const [src, use] of bySrc) {
    const rel = src.slice(6);
    const file = join(root, rel);
    if (!existsSync(file)) continue;
    const p = await probeSource(file);
    const ops: string[] = [];
    let fpsMode: FpsMode | undefined;
    const vf: string[] = [];
    const scaleTo = (w: number, h: number) => vf.push(`scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos`, `crop=${w}:${h}`);
    let ext = "mp4";
    let args: string[] = [];
    if (p.image) {
      // Fill-the-frame images below the output size get upscaled; overlays (small boxes) are kept.
      if (p.width && p.height && use.need.width >= target.width * 0.6 && (p.width < use.need.width || p.height < use.need.height)) {
        ops.push(`upscale ${p.width}×${p.height}→${use.need.width}×${use.need.height}`);
        scaleTo(use.need.width, use.need.height);
        ext = "png";
        args = ["-vf", vf.join(",")];
      }
    } else if (p.video) {
      if (p.width && p.height && (p.width < use.need.width || p.height < use.need.height)) {
        ops.push(`upscale ${p.width}×${p.height}→${use.need.width}×${use.need.height}`);
        scaleTo(use.need.width, use.need.height);
      }
      if (p.vfr) {
        ops.push(`constant ${Math.round(p.fps ?? 30)} fps (was variable)`);
      }
      if (p.fps && p.fps < target.fps - 0.5) {
        fpsMode = o.fpsModes?.[src] ?? chooseFpsMode(p.fps, target.fps, use.durationSec);
        if (fpsMode === "interpolate") {
          ops.push(`interpolate ${Math.round(p.fps)}→${target.fps} fps`);
          vf.push(`minterpolate=fps=${target.fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1`);
        }
      }
      if (p.audio && (p.sampleRate !== 48000 || (p.bits ?? 16) < 24)) ops.push("audio 48 kHz / 24-bit");
      if (ops.length) args = [...(vf.length ? ["-vf", vf.join(",")] : []), ...(p.vfr ? ["-fps_mode", "cfr", "-r", String(Math.round(p.fps ?? 30))] : []), "-c:v", "libx264", "-preset", "medium", "-crf", "14", "-pix_fmt", "yuv420p", ...(p.audio ? ["-c:a", "pcm_s24le", "-ar", "48000"] : ["-an"])];
      ext = "mov"; // PCM audio needs MOV
    } else if (p.audio && (p.sampleRate !== 48000 || (p.bits ?? 16) < 24)) {
      ops.push("audio 48 kHz / 24-bit");
      ext = "wav";
      args = ["-c:a", "pcm_s24le", "-ar", "48000"];
    }
    if (!ops.length) continue;
    const hash = await fileHash(file);
    const key = createHash("sha256").update(JSON.stringify([hash, ops, target.fps, use.need])).digest("hex").slice(0, 32);
    const [hit] = await db.select().from(tables.mediaCache).where(and(eq(tables.mediaCache.key, key), eq(tables.mediaCache.projectId, projectId)));
    let out = hit && existsSync(join(root, hit.path)) ? hit.path : null;
    const cached = !!out;
    if (!out) {
      out = `prepared/${key.slice(0, 16)}.${ext}`;
      const abs = join(root, out);
      let done = false;
      if (ops.some((x) => x.startsWith("upscale")) && o.deps?.upscale) done = await o.deps.upscale(file, abs, { ...target, ...use.need }).catch(() => false);
      if (!done) await run("ffmpeg", ["-y", "-v", "error", "-i", file, ...args, abs]);
      const [asset] = await db.select().from(tables.assets).where(and(eq(tables.assets.projectId, projectId), eq(tables.assets.path, rel)));
      await db.insert(tables.assets).values({
        id: newId("ast"),
        projectId,
        kind: p.image ? "image" : p.video ? "video" : "audio",
        path: out,
        originalName: `${asset?.originalName ?? rel} (prepared)`,
        mime: ext === "png" ? "image/png" : ext === "wav" ? "audio/wav" : "video/quicktime",
        sizeBytes: (await stat(abs)).size,
        meta: { ...(asset?.meta as object), prepared: { from: src, ops, fpsMode, target } },
      });
      await db.insert(tables.mediaCache).values({ key, projectId, assetId: asset?.id ?? "", path: out, op: ops.join("; "), meta: { from: src, fpsMode, target } }).onConflictDoNothing();
    }
    replace.set(src, `asset:${out}`);
    items.push({ src, out: `asset:${out}`, ops, fpsMode, cached, layerIds: use.layerIds });
  }
  const next: CompositionDoc = structuredClone(doc);
  for (const t of next.tracks) for (const l of t.layers) if (l.src && replace.has(l.src)) l.src = replace.get(l.src)!;
  for (const a of next.audio) for (const c of a.clips) if (replace.has(c.src)) c.src = replace.get(c.src)!;
  return { doc: next, items };
};
