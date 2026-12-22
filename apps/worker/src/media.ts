import { execFile, spawn } from "node:child_process";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Media derivatives for the Studio (all made with the ffmpeg on PATH, nothing else to install):
 * 720p proxies for smooth scrubbing, filmstrip thumbnails, waveform peaks, silence detection and noise reduction.
 */

const ff = (args: string[]) =>
  new Promise<string>((ok, fail) =>
    execFile("ffmpeg", ["-hide_banner", "-nostats", ...args], { maxBuffer: 64e6 }, (err, _o, errOut) =>
      err ? fail(new Error(`ffmpeg: ${String(errOut).slice(-400) || err.message}`)) : ok(String(errOut)),
    ),
  );

/** Write to a temp file first so a half-written derivative is never served. */
const atomic = async (out: string, make: (tmp: string) => Promise<unknown>) => {
  mkdirSync(dirname(out), { recursive: true });
  const tmp = out.replace(/(\.\w+)$/, `.part$1`);
  try {
    await make(tmp);
    renameSync(tmp, out);
  } finally {
    rmSync(tmp, { force: true });
  }
};

/** 720p (long edge 1280) H.264 proxy with a keyframe every 15 frames so seeking is instant. */
export const makeProxy = (src: string, out: string) =>
  atomic(out, (tmp) =>
    ff(["-y", "-i", src, "-vf", "scale='if(gt(iw,ih),min(1280,iw),-2)':'if(gt(iw,ih),-2,min(1280,ih))'", "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-g", "15", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", tmp]),
  );

export type Filmstrip = { path: string; everySec: number; count: number; cols: number; w: number; h: number };

/** Up to 60 small frames tiled into one JPEG. */
export const makeFilmstrip = async (src: string, out: string, durationSec: number, relPath: string): Promise<Filmstrip> => {
  const count = Math.max(1, Math.min(60, Math.ceil(durationSec / 2)));
  const everySec = durationSec / count;
  const cols = Math.min(10, count);
  const rows = Math.ceil(count / cols);
  const w = 160;
  const h = 90;
  await atomic(out, (tmp) =>
    ff(["-y", "-i", src, "-vf", `fps=${(1 / everySec).toFixed(6)},scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},tile=${cols}x${rows}`, "-frames:v", "1", "-q:v", "5", tmp]),
  );
  return { path: relPath, everySec, count, cols, w, h };
};

/** Peak level per 1/50 s (0..255), as base64. 50 peaks/s is enough to draw a waveform at any zoom we use. */
export const PEAKS_PER_SEC = 50;
export const makePeaks = (src: string, out: string) =>
  new Promise<{ path: string; perSec: number; count: number }>((ok, fail) => {
    const rate = 8000;
    const bucket = rate / PEAKS_PER_SEC;
    const p = spawn("ffmpeg", ["-v", "error", "-i", src, "-vn", "-ac", "1", "-ar", String(rate), "-f", "s16le", "-"]);
    const peaks: number[] = [];
    let max = 0;
    let n = 0;
    let carry: Buffer | null = null;
    p.stdout.on("data", (chunk: Buffer) => {
      let buf = carry ? Buffer.concat([carry, chunk]) : chunk;
      const usable = buf.length - (buf.length % 2);
      carry = usable < buf.length ? buf.subarray(usable) : null;
      buf = buf.subarray(0, usable);
      for (let i = 0; i < buf.length; i += 2) {
        const v = Math.abs(buf.readInt16LE(i));
        if (v > max) max = v;
        if (++n === bucket) {
          peaks.push(Math.min(255, Math.round(Math.sqrt(max / 32768) * 255))); // sqrt: quiet speech stays visible
          max = 0;
          n = 0;
        }
      }
    });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => {
      if (code !== 0) return fail(new Error(`ffmpeg peaks: ${err.slice(-300)}`));
      if (n) peaks.push(Math.min(255, Math.round(Math.sqrt(max / 32768) * 255)));
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, JSON.stringify({ perSec: PEAKS_PER_SEC, data: Buffer.from(peaks).toString("base64") }));
      ok({ path: out, perSec: PEAKS_PER_SEC, count: peaks.length });
    });
  });

export type Range = { startSec: number; endSec: number };

/** Silent stretches of at least `minSec` (below `noiseDb`). Times are in the source file. */
export const detectSilences = async (src: string, minSec = 0.7, noiseDb = -35): Promise<Range[]> => {
  const log = await ff(["-i", src, "-vn", "-af", `silencedetect=noise=${noiseDb}dB:d=${minSec}`, "-f", "null", "-"]);
  const out: Range[] = [];
  let start: number | null = null;
  for (const line of log.split(/\r?\n/)) {
    const s = line.match(/silence_start: (-?[\d.]+)/);
    const e = line.match(/silence_end: ([\d.]+)/);
    if (s) start = Math.max(0, Number(s[1]));
    else if (e && start !== null) {
      out.push({ startSec: start, endSec: Number(e[1]) });
      start = null;
    }
  }
  if (start !== null) {
    const d = log.match(/Duration: (\d+):(\d+):([\d.]+)/);
    if (d) out.push({ startSec: start, endSec: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) });
  }
  return out;
};

/**
 * Noise reduction with ffmpeg's FFT denoiser (afftdn) plus a gentle high-pass for rumble. Writes 48 kHz WAV for
 * audio, or keeps the picture (stream copy) for video. DeepFilterNet would need a local install, which we avoid.
 */
export const denoise = (src: string, out: string, isVideo: boolean, strength: "light" | "medium" | "strong" = "medium") => {
  const nr = { light: 8, medium: 14, strong: 22 }[strength];
  const af = `highpass=f=70,afftdn=nr=${nr}:nf=-35:tn=1`;
  return atomic(out, (tmp) =>
    isVideo
      ? ff(["-y", "-i", src, "-map", "0:v?", "-map", "0:a", "-c:v", "copy", "-af", af, "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", tmp])
      : ff(["-y", "-i", src, "-vn", "-af", af, "-ar", "48000", "-c:a", "pcm_s16le", tmp]),
  );
};
