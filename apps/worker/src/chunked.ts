import { execFile } from "node:child_process";
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { RENDER_TIERS, tierFps, tierScale, type CompositionDoc } from "@kvaos/shared";
import { loudnormToWav, type Loudness } from "./loudness";
import { countFrames, probe, type ProbeResult } from "./probe";
import { freePort, prepareRender, type RenderJob } from "./render";

/**
 * Chunked parallel render (master prompt §17.3), self-hosted:
 *   1. the timeline is split into frame-range chunks; each is rendered muted and encoded straight to the
 *      final codec (H.265 Main10 for 4K masters), several at a time;
 *   2. the audio mix is rendered once (no frames needed), then two-pass loudnorm → 48 kHz / 24-bit;
 *   3. chunks are joined without re-encoding (concat demuxer, every chunk starts on a key frame),
 *      the audio is muxed, and ffprobe checks size, fps, codec profile, frame count and A/V drift.
 * A failed chunk is retried on its own; finished chunks on disk are reused when a job is resumed.
 */

export type ChunkInfo = { index: number; from: number; to: number; attempts: number; seconds: number; reused: boolean };

export type ChunkedOptions = {
  /** Frames per chunk (default: 4 s of video, at least 60 frames). */
  chunkFrames?: number;
  /** Chunks rendered at the same time (default 2). */
  parallel?: number;
  /** Browser tabs per chunk (default: cores / parallel). */
  concurrency?: number;
  /** Tries per chunk before the job fails (default 3). */
  maxAttempts?: number;
  /** Folder for chunks and intermediates (kept on failure so a resumed job reuses finished chunks). */
  workDir?: string;
  /** ProRes 422 HQ MOV master instead of H.265 MP4 (uhd_hfr option). */
  prores?: boolean;
  /** Test hook: throw to simulate a worker failure for this chunk/attempt. */
  failChunk?: (index: number, attempt: number) => boolean;
  /** Same, serializable for job files: ["<chunk>:<attempt>", …]. */
  simulateFailures?: string[];
};

export type ChunkedResult = {
  outFile: string;
  probe: ProbeResult;
  frames: number;
  expectedFrames: number;
  avDriftSec: number | null;
  loudness?: { targetLufs: number; before: Loudness; after: Loudness };
  chunks: ChunkInfo[];
  /** Encoder of the 10-bit master (hevc_nvenc or libx265), when one was used. */
  encoder?: string;
  seconds: number;
};

const ff = (args: string[]) =>
  new Promise<string>((ok, fail) =>
    execFile("ffmpeg", ["-hide_banner", "-nostats", "-v", "error", ...args], { maxBuffer: 50e6 }, (err, _o, e) => (err ? fail(new Error(`ffmpeg: ${String(e).slice(-400) || err.message}`)) : ok(String(e)))),
  );

/** Which H.265 encoder makes the 10-bit masters: NVENC when the GPU can (checked once), else libx265. */
let hevcEncoder: Promise<"hevc_nvenc" | "libx265"> | null = null;
export const pickHevcEncoder = (): Promise<"hevc_nvenc" | "libx265"> => {
  const forced = process.env.KVAOS_HEVC_ENCODER;
  if (forced === "libx265" || forced === "hevc_nvenc") return Promise.resolve(forced);
  hevcEncoder ??= ff(["-f", "lavfi", "-i", "testsrc2=s=256x256:d=0.2", "-c:v", "hevc_nvenc", "-profile:v", "main10", "-pix_fmt", "p010le", "-f", "null", "-"])
    .then(() => "hevc_nvenc" as const)
    .catch(() => "libx265" as const);
  return hevcEncoder;
};

/** 10-bit ProRes chunk → H.265 Main10 (BT.709 tags). */
const encodeMain10 = async (input: string, output: string, crf: number) => {
  const enc = await pickHevcEncoder();
  const color = ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"];
  const v =
    enc === "hevc_nvenc"
      ? ["-c:v", "hevc_nvenc", "-profile:v", "main10", "-pix_fmt", "p010le", "-preset", "p5", "-rc", "vbr", "-cq", String(crf + 1), "-b:v", "0"]
      : ["-c:v", "libx265", "-profile:v", "main10", "-pix_fmt", "yuv420p10le", "-preset", "medium", "-crf", String(crf), "-x265-params", "log-level=error"];
  await ff(["-y", "-i", input, "-an", ...v, ...color, "-tag:v", "hvc1", output]);
  return enc;
};

/** Splits [0, total) into ranges of `size` frames: [from, to] inclusive, as Remotion's frameRange. */
export const chunkRanges = (total: number, size: number): Array<[number, number]> => {
  const out: Array<[number, number]> = [];
  for (let from = 0; from < total; from += size) out.push([from, Math.min(total, from + size) - 1]);
  return out;
};

/** Runs `fn` over items with at most `limit` running at once; resolves in order. */
const pool = async <T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = new Array(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  });
  await Promise.all(lanes);
  return out;
};

export const renderChunked = async (job: RenderJob & ChunkedOptions): Promise<ChunkedResult> => {
  const started = Date.now();
  const tier = RENDER_TIERS[job.tier];
  job.onProgress?.({ stage: "preparing", progress: 0 });
  const { doc, compiled, serveUrl, server, port } = await prepareRender(job);
  const workDir = job.workDir ?? `${job.outFile}.chunks`;
  mkdirSync(workDir, { recursive: true });
  try {
    const fps = tierFps(tier, doc.fps);
    const atFps: CompositionDoc = { ...doc, fps };
    const inputProps = { doc: atFps, assetBaseUrl: server.url, compiledLayers: compiled };
    const composition = await selectComposition({ serveUrl, id: "Main", inputProps, port });
    const total = composition.durationInFrames;
    const size = job.chunkFrames ?? Math.max(60, fps * 4);
    const ranges = chunkRanges(total, size);
    const parallel = Math.max(1, job.parallel ?? 2);
    const concurrency = job.concurrency ?? Math.max(1, Math.floor(cpus().length / parallel));
    const scale = tierScale(tier, doc.width, doc.height);
    const prores = job.prores === true;
    const ext = prores ? "mov" : "mp4";
    // Remotion's bundled encoder makes 8-bit H.265 only: 10-bit masters go through a ProRes 10-bit intermediate.
    const viaProres = prores || tier.tenBit === true;
    const done = new Array(ranges.length).fill(0) as number[];
    const report = () => {
      const rendered = done.reduce((a, b) => a + b, 0);
      const elapsed = (Date.now() - started) / 1000;
      const progress = rendered / total;
      job.onProgress?.({ stage: "rendering", progress: progress * 0.9, renderedFrames: rendered, totalFrames: total, etaSec: progress > 0.02 ? Math.round((elapsed / progress) * (1 - progress)) : undefined } as never);
    };

    // 1. Picture chunks.
    const chunks = await pool(ranges, parallel, async ([from, to]) => {
      const index = ranges.findIndex((r) => r[0] === from);
      const file = join(workDir, `chunk_${String(index).padStart(4, "0")}.${ext}`);
      const t0 = Date.now();
      const want = to - from + 1;
      if (existsSync(file) && statSync(file).size > 0 && countFrames(file) === want) {
        done[index] = want;
        report();
        return { index, from, to, attempts: 0, seconds: 0, reused: true, file };
      }
      const maxAttempts = job.maxAttempts ?? 3;
      for (let attempt = 1; ; attempt++) {
        try {
          if (job.failChunk?.(index, attempt) || job.simulateFailures?.includes(`${index}:${attempt}`)) throw new Error(`simulated failure of chunk ${index}`);
          const target = viaProres && !prores ? `${file}.prores.mov` : file;
          await renderMedia({
            composition,
            serveUrl,
            inputProps,
            // Each parallel render serves the bundle on its own port.
            port: await freePort(),
            frameRange: [from, to],
            muted: true,
            outputLocation: target,
            codec: viaProres ? "prores" : tier.codec === "h265" ? "h265" : "h264",
            ...(viaProres ? { proResProfile: "hq" as const, pixelFormat: "yuv422p10le" as const } : { crf: tier.crf, pixelFormat: "yuv420p" as const }),
            colorSpace: "bt709",
            scale,
            concurrency,
            chromiumOptions: { gl: "angle" },
            onProgress: ({ renderedFrames }) => {
              done[index] = renderedFrames;
              report();
            },
          });
          if (target !== file) {
            try {
              await encodeMain10(target, file, tier.crf ?? 18);
            } finally {
              rmSync(target, { force: true });
            }
          }
          if (countFrames(file) !== want) throw new Error(`chunk ${index}: expected ${want} frames, got ${countFrames(file)}`);
          done[index] = want;
          report();
          return { index, from, to, attempts: attempt, seconds: (Date.now() - t0) / 1000, reused: false, file };
        } catch (e) {
          rmSync(file, { force: true });
          rmSync(`${file}.prores.mov`, { force: true });
          done[index] = 0;
          job.log?.(`chunk ${index} attempt ${attempt} failed: ${(e as Error).message}`);
          if (attempt >= maxAttempts) throw new Error(`Chunk ${index} (frames ${from}–${to}) failed ${attempt} times: ${(e as Error).message}`);
        }
      }
    });

    // 2. Audio once, normalised.
    job.onProgress?.({ stage: "audio", progress: 0.92 });
    const rawWav = join(workDir, "audio.raw.wav");
    const wav = join(workDir, "audio.wav");
    await renderMedia({ composition, serveUrl, inputProps, port: await freePort(), codec: "wav", outputLocation: rawWav, chromiumOptions: { gl: "angle" } });
    const target = doc.loudnessLufs ?? tier.loudnessLufs;
    const loud = await loudnormToWav(rawWav, wav, target);

    // 3. Lossless concat + mux + verify.
    job.onProgress?.({ stage: "muxing", progress: 0.96 });
    const list = join(workDir, "chunks.txt");
    writeFileSync(list, chunks.map((c) => `file '${c.file.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n"));
    const video = join(workDir, `video.${ext}`);
    await ff(["-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", video]);
    mkdirSync(dirname(job.outFile), { recursive: true });
    await ff([
      "-y", "-i", video, "-i", wav, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy",
      ...(prores ? ["-c:a", "pcm_s24le"] : ["-c:a", "aac", "-b:a", tier.audioBitrate, "-tag:v", tier.codec === "h265" ? "hvc1" : "avc1", "-movflags", "+faststart"]),
      "-ar", "48000", job.outFile,
    ]);
    job.onProgress?.({ stage: "verifying", progress: 0.99 });
    const info = probe(job.outFile);
    const frames = countFrames(job.outFile);
    const vDur = info.video?.durationSec ?? frames / fps;
    const avDriftSec = info.audio?.durationSec !== undefined ? Math.abs(info.audio.durationSec - vDur) : null;
    if (frames !== total) throw new Error(`Final file has ${frames} frames, expected ${total}`);
    rmSync(workDir, { recursive: true, force: true });
    return {
      outFile: job.outFile,
      probe: info,
      frames,
      expectedFrames: total,
      avDriftSec,
      loudness: { targetLufs: target, before: loud.before, after: loud.after },
      chunks: chunks.map(({ file: _f, ...c }) => c),
      encoder: viaProres && !prores ? await pickHevcEncoder() : undefined,
      seconds: (Date.now() - started) / 1000,
    };
  } finally {
    await server.close();
  }
};
