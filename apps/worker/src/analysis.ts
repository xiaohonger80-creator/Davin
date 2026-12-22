import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Media analysis with the ffmpeg on PATH (nothing to install): beat maps for music, scene cuts and a shot list
 * for reference videos, motion level per shot. Pure DSP; no network.
 */

const run = (args: string[], binary = false) =>
  new Promise<{ out: Buffer; err: string }>((ok, fail) =>
    execFile("ffmpeg", ["-hide_banner", "-nostats", ...args], { maxBuffer: 512e6, encoding: "buffer" }, (e, out, err) =>
      e ? fail(new Error(`ffmpeg: ${String(err).slice(-400) || e.message}`)) : ok({ out: binary ? (out as Buffer) : Buffer.alloc(0), err: String(err) }),
    ),
  );

/* ---------------- beat map ---------------- */

export type BeatMap = {
  bpm: number;
  /** Beat times (s). */
  beats: number[];
  /** Bar (downbeat) times (s), 4/4. */
  bars: number[];
  /** Sections by energy: intro / verse / chorus / bridge / outro guesses. */
  sections: { startSec: number; endSec: number; energy: number; label: string }[];
  durationSec: number;
  confidence: number;
};

const SR = 11025;
const HOP = 256; // ≈ 23 ms
const WIN = 1024;

/** Mono PCM samples at 11.025 kHz (first `maxSec` seconds). */
export const decodeMono = async (file: string, maxSec = 600): Promise<Float32Array> => {
  const { out } = await run(["-i", file, "-t", String(maxSec), "-vn", "-ac", "1", "-ar", String(SR), "-f", "s16le", "-acodec", "pcm_s16le", "-"], true);
  const n = Math.floor(out.length / 2);
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) s[i] = out.readInt16LE(i * 2) / 32768;
  return s;
};

/** Onset strength: positive change of log energy in 4 frequency bands (cheap spectral flux), per hop. */
export const onsetEnvelope = (s: Float32Array): { env: Float32Array; rms: Float32Array } => {
  const frames = Math.max(0, Math.floor((s.length - WIN) / HOP));
  const env = new Float32Array(frames);
  const rms = new Float32Array(frames);
  // One-pole filters split low / low-mid / high-mid / high without an FFT.
  let prev = [0, 0, 0, 0];
  for (let f = 0; f < frames; f++) {
    let lp1 = 0, lp2 = 0, lp3 = 0;
    const e = [0, 0, 0, 0];
    let tot = 0;
    for (let i = 0; i < WIN; i++) {
      const x = s[f * HOP + i]!;
      lp1 += 0.08 * (x - lp1); // < ~150 Hz
      lp2 += 0.3 * (x - lp2); // < ~600 Hz
      lp3 += 0.7 * (x - lp3); // < ~2.5 kHz
      e[0]! += lp1 * lp1;
      e[1]! += (lp2 - lp1) ** 2;
      e[2]! += (lp3 - lp2) ** 2;
      e[3]! += (x - lp3) ** 2;
      tot += x * x;
    }
    const le = e.map((v) => Math.log1p(1000 * v));
    let flux = 0;
    for (let b = 0; b < 4; b++) flux += Math.max(0, le[b]! - prev[b]!) * (b === 0 ? 1.5 : 1);
    prev = le;
    env[f] = flux;
    rms[f] = Math.sqrt(tot / WIN);
  }
  // Remove the local mean so sustained loudness does not look like onsets.
  const out = new Float32Array(frames);
  const half = 8;
  for (let f = 0; f < frames; f++) {
    let m = 0, c = 0;
    for (let k = Math.max(0, f - half); k < Math.min(frames, f + half + 1); k++) {
      m += env[k]!;
      c++;
    }
    out[f] = Math.max(0, env[f]! - m / c);
  }
  return { env: out, rms };
};

/** Tempo by autocorrelation of the onset envelope (60–180 BPM, favouring 90–130), beats by dynamic phase tracking. */
export const beatsFromEnvelope = (env: Float32Array, rms: Float32Array): BeatMap => {
  const fps = SR / HOP;
  const durationSec = (env.length * HOP + WIN) / SR;
  const minLag = Math.floor((60 / 180) * fps);
  const maxLag = Math.ceil((60 / 60) * fps);
  let best = minLag;
  let bestScore = -Infinity;
  let total = 0;
  const scores: number[] = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    let ac = 0;
    for (let i = lag; i < env.length; i++) ac += env[i]! * env[i - lag]!;
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 115) / 0.9) ** 2); // gentle preference around 115 BPM
    const sc = ac * prior;
    scores.push(sc);
    total += sc;
    if (sc > bestScore) {
      bestScore = sc;
      best = lag;
    }
  }
  // Refine the period to a fraction of a frame by parabolic interpolation.
  const i = best - minLag;
  const y0 = scores[i - 1] ?? scores[i]!, y1 = scores[i]!, y2 = scores[i + 1] ?? scores[i]!;
  const delta = y0 - 2 * y1 + y2 !== 0 ? (0.5 * (y0 - y2)) / (y0 - 2 * y1 + y2) : 0;
  const period = best + Math.max(-0.5, Math.min(0.5, delta));
  const bpm = Math.round(((60 * fps) / period) * 10) / 10;

  // Phase: the offset whose beat grid collects the most onset energy.
  let phase = 0;
  let phaseScore = -Infinity;
  for (let p = 0; p < Math.ceil(period); p++) {
    let s = 0;
    for (let t = p; t < env.length; t += period) s += env[Math.round(t)] ?? 0;
    if (s > phaseScore) {
      phaseScore = s;
      phase = p;
    }
  }
  // Walk the grid, letting each beat move ±10 % of a period to the nearest onset peak (tempo drift).
  const beats: number[] = [];
  let t = phase;
  while (t < env.length) {
    const r = Math.max(1, Math.round(period * 0.1));
    let bt = Math.round(t);
    let bv = env[bt] ?? 0;
    for (let k = Math.max(0, Math.round(t) - r); k <= Math.min(env.length - 1, Math.round(t) + r); k++)
      if ((env[k] ?? 0) > bv * 1.15) {
        bv = env[k]!;
        bt = k;
      }
    beats.push(Math.round(((bt * HOP + WIN / 2) / SR) * 1000) / 1000);
    t = bt + period;
  }
  // Downbeats: the beat position (mod 4) with the strongest low-end onsets.
  const strength = [0, 0, 0, 0];
  beats.forEach((b, k) => (strength[k % 4]! += env[Math.round((b * SR - WIN / 2) / HOP)] ?? 0));
  const down = strength.indexOf(Math.max(...strength));
  const bars = beats.filter((_, k) => k % 4 === down);

  // Sections: RMS per 4 bars, boundaries where energy changes by > 35 %.
  const sections: BeatMap["sections"] = [];
  const barRms = (a: number, b: number) => {
    const fa = Math.max(0, Math.floor((a * SR) / HOP)), fb = Math.min(rms.length, Math.ceil((b * SR) / HOP));
    let s = 0;
    for (let f = fa; f < fb; f++) s += rms[f]!;
    return fb > fa ? s / (fb - fa) : 0;
  };
  const blocks: { a: number; b: number; e: number }[] = [];
  for (let k = 0; k < bars.length; k += 4) {
    const a = k === 0 ? 0 : bars[k]!;
    const b = bars[k + 4] ?? durationSec;
    blocks.push({ a, b, e: barRms(a, b) });
  }
  for (const blk of blocks) {
    const last = sections[sections.length - 1];
    if (last && Math.abs(blk.e - last.energy) / Math.max(1e-6, last.energy) < 0.35) {
      last.endSec = blk.b;
      last.energy = (last.energy + blk.e) / 2;
    } else sections.push({ startSec: blk.a, endSec: blk.b, energy: blk.e, label: "" });
  }
  const maxE = Math.max(1e-6, ...sections.map((s) => s.energy));
  sections.forEach((s, k) => {
    const rel = s.energy / maxE;
    s.label = k === 0 && rel < 0.7 ? "intro" : k === sections.length - 1 && rel < 0.7 ? "outro" : rel > 0.85 ? "chorus" : rel > 0.55 ? "verse" : "bridge";
    s.energy = Math.round(s.energy * 1e4) / 1e4;
  });
  const confidence = Math.max(0, Math.min(1, (bestScore / Math.max(1e-9, total / scores.length) - 1) / 3));
  return { bpm, beats, bars, sections, durationSec: Math.round(durationSec * 1000) / 1000, confidence: Math.round(confidence * 100) / 100 };
};

export const detectBeats = async (file: string, maxSec = 600): Promise<BeatMap> => {
  const s = await decodeMono(file, maxSec);
  const { env, rms } = onsetEnvelope(s);
  if (env.length < 64) throw new Error("Audio too short for a beat map");
  return beatsFromEnvelope(env, rms);
};

/* ---------------- scene cuts / reference video ---------------- */

export type Shot = { idx: number; startSec: number; endSec: number; durationSec: number; motion?: "static" | "slow" | "fast"; keyframe?: string };

/** Hard cuts with ffmpeg's scene score (0–1). */
export const detectSceneCuts = async (file: string, threshold = 0.3): Promise<{ cuts: number[]; durationSec: number }> => {
  const { err } = await run(["-i", file, "-an", "-vf", `scale=320:-2,select='gt(scene\\,${threshold})',showinfo`, "-f", "null", "-"]);
  const cuts: number[] = [];
  for (const line of err.split(/\r?\n/)) {
    const m = line.match(/pts_time:([\d.]+)/);
    if (m && line.includes("Parsed_showinfo")) cuts.push(Math.round(Number(m[1]) * 1000) / 1000);
  }
  const d = err.match(/Duration: (\d+):(\d+):([\d.]+)/);
  const durationSec = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : (cuts[cuts.length - 1] ?? 0);
  // Ignore flashes: cuts closer than 0.25 s to the previous one.
  const clean = cuts.filter((c, i) => c > 0.1 && (i === 0 || c - cuts[i - 1]! > 0.25));
  return { cuts: clean, durationSec };
};

export const shotsFromCuts = (cuts: number[], durationSec: number): Shot[] => {
  const edges = [0, ...cuts.filter((c) => c < durationSec - 0.05), durationSec];
  return edges.slice(0, -1).map((a, i) => ({ idx: i, startSec: a, endSec: edges[i + 1]!, durationSec: Math.round((edges[i + 1]! - a) * 1000) / 1000 }));
};

/** Mean frame difference inside a shot (YDIF from signalstats): static < 2 ≤ slow < 7 ≤ fast. */
const motionOf = async (file: string, s: Shot) => {
  const len = Math.min(s.durationSec, 3);
  if (len < 0.2) return "static" as const;
  const { err } = await run(["-ss", String(s.startSec + Math.min(0.1, s.durationSec / 4)), "-t", String(len * 0.8), "-i", file, "-an", "-vf", "scale=160:-2,signalstats,metadata=print:key=lavfi.signalstats.YDIF", "-f", "null", "-"]);
  const vals = [...err.matchAll(/YDIF=([\d.]+)/g)].map((m) => Number(m[1]));
  const mean = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  return mean < 2 ? ("static" as const) : mean < 7 ? ("slow" as const) : ("fast" as const);
};

export type ReferenceAnalysis = {
  durationSec: number;
  shots: Shot[];
  pacing: { cutsPerMin: number; avgShotSec: number; medianShotSec: number; shortestSec: number; longestSec: number };
  beats?: BeatMap;
};

/** Shot list of a reference video: cuts, lengths, motion level and one keyframe (JPEG) per shot. */
export const analyzeReference = async (file: string, outDir: string, o: { threshold?: number; maxShots?: number; withBeats?: boolean } = {}): Promise<ReferenceAnalysis> => {
  const { cuts, durationSec } = await detectSceneCuts(file, o.threshold ?? 0.3);
  const shots = shotsFromCuts(cuts, durationSec).slice(0, o.maxShots ?? 60);
  mkdirSync(outDir, { recursive: true });
  for (const s of shots) {
    s.motion = await motionOf(file, s).catch(() => undefined);
    const kf = join(outDir, `shot_${String(s.idx).padStart(3, "0")}.jpg`);
    await run(["-y", "-ss", String(s.startSec + s.durationSec / 2), "-i", file, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", kf]).then(() => (s.keyframe = kf)).catch(() => {});
  }
  const lens = shots.map((s) => s.durationSec).sort((a, b) => a - b);
  const pacing = {
    cutsPerMin: Math.round((cuts.length / Math.max(1, durationSec)) * 60 * 10) / 10,
    avgShotSec: Math.round((durationSec / Math.max(1, shots.length)) * 100) / 100,
    medianShotSec: lens[Math.floor(lens.length / 2)] ?? durationSec,
    shortestSec: lens[0] ?? durationSec,
    longestSec: lens[lens.length - 1] ?? durationSec,
  };
  const beats = o.withBeats ? await detectBeats(file, Math.min(600, durationSec + 1)).catch(() => undefined) : undefined;
  return { durationSec, shots, pacing, beats };
};

/* ---------------- subject tracking for 9:16 reframes ---------------- */

/**
 * Horizontal centre of the main subject over time, without a model download: in small decoded frames, pixels
 * with skin chroma (YCbCr) are weighted by how much they move (a talking face moves; a skin-coloured wall does
 * not). Falls back to the previous position, then the centre. Good enough for "keep the speaker in frame".
 */
export const trackSubject = async (file: string, startSec: number, durationSec: number, sampleFps = 2): Promise<{ t: number; cx: number }[]> => {
  const W = 96;
  const { err } = await run(["-ss", String(startSec), "-t", "0.1", "-i", file, "-an", "-vf", `scale=${W}:-2,showinfo`, "-frames:v", "1", "-f", "null", "-"]);
  const sz = err.match(/s:(\d+)x(\d+)/);
  const H = sz ? Number(sz[2]) : 54;
  const { out } = await run(["-ss", String(startSec), "-t", String(durationSec), "-i", file, "-an", "-vf", `fps=${sampleFps},scale=${W}:${H}`, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], true);
  const frameBytes = W * H * 3;
  const n = Math.floor(out.length / frameBytes);
  const res: { t: number; cx: number }[] = [];
  let prev: Buffer | null = null;
  let last = 0.5;
  for (let f = 0; f < n; f++) {
    const fr = out.subarray(f * frameBytes, (f + 1) * frameBytes);
    let sw = 0, sx = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 3;
        const r = fr[i]!, g = fr[i + 1]!, b = fr[i + 2]!;
        const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
        if (cb < 77 || cb > 127 || cr < 133 || cr > 173) continue;
        const motion = prev ? Math.abs(r - prev[i]!) + Math.abs(g - prev[i + 1]!) + Math.abs(b - prev[i + 2]!) : 30;
        const w = 1 + motion / 20 + (y < H * 0.6 ? 0.5 : 0); // faces sit in the upper part of the frame
        sw += w;
        sx += w * x;
      }
    const cx = sw > W * H * 0.004 ? sx / sw / (W - 1) : last;
    last = cx;
    res.push({ t: Math.round((f / sampleFps) * 1000) / 1000, cx: Math.round(cx * 1000) / 1000 });
    prev = fr;
  }
  return res;
};