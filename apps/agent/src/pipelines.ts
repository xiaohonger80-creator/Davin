import { execFile } from "node:child_process";
import { mkdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, getDb, newId, tables } from "@kvaos/db";
import {
  applyOps,
  estimateWords,
  reframeKeyframes,
  scoreHighlights,
  snapTrackToBeats,
  cutsOnBars,
  wordsToSegments,
  type CompositionDoc,
  type Layer,
  type SrcWord,
} from "@kvaos/shared";
import { analyzeReference, detectBeats, trackSubject, type BeatMap } from "@kvaos/worker/analysis";
import { detectSilences } from "@kvaos/worker/media";
import { assetsDir, latestComposition, projectRoot, saveComposition } from "./project";
import { createVariant } from "./variants";

/**
 * Phase 5 media pipelines that sit between the tools and the workers: beat maps, snapping cuts to the beat,
 * reference-video analysis, transcripts, podcast → ranked 9:16 clips, and the dubbing pipeline.
 */

const run = (cmd: string, args: string[]) =>
  new Promise<string>((ok, fail) => execFile(cmd, args, { maxBuffer: 20e6 }, (err, out, errOut) => (err ? fail(new Error(`${cmd}: ${String(errOut).slice(-300) || err.message}`)) : ok(String(out)))));

const assetRow = async (projectId: string, src: string) => {
  const path = src.replace(/^asset:/, "");
  const [row] = await (await getDb()).select().from(tables.assets).where(and(eq(tables.assets.projectId, projectId), eq(tables.assets.path, path)));
  if (!row) throw new Error(`Unknown asset ${src}`);
  return { row, file: join(assetsDir(projectId), path), meta: (row.meta ?? {}) as Record<string, unknown> };
};

const setMeta = async (id: string, meta: Record<string, unknown>) => (await getDb()).update(tables.assets).set({ meta }).where(eq(tables.assets.id, id));

/* ---------------- beats ---------------- */

/** Beat map of a music asset, measured once and kept in its meta. */
export const ensureBeatMap = async (projectId: string, src: string): Promise<BeatMap> => {
  const { row, file, meta } = await assetRow(projectId, src);
  if (meta.beatMap) return meta.beatMap as BeatMap;
  const bm = await detectBeats(file);
  await setMeta(row.id, { ...meta, beatMap: bm });
  return bm;
};

export const beatSummary = (bm: BeatMap, shotSec = 4) => ({
  bpm: bm.bpm,
  confidence: bm.confidence,
  beats: bm.beats.length,
  bars: bm.bars.length,
  barSec: bm.bars.length > 1 ? Math.round(((bm.bars[bm.bars.length - 1]! - bm.bars[0]!) / (bm.bars.length - 1)) * 1000) / 1000 : null,
  sections: bm.sections.map((s) => ({ label: s.label, startSec: Math.round(s.startSec * 100) / 100, endSec: Math.round(s.endSec * 100) / 100 })),
  suggestedCuts: cutsOnBars(bm.bars, bm.durationSec, shotSec, bm.sections.map((s) => s.startSec)),
});

/** Moves the cuts of one picture track onto the beats of the music in the composition (or `musicSrc`). */
export const snapCutsToBeats = async (projectId: string, trackId: string, musicSrc?: string, by = "davin", tolSec = 0.25) => {
  const cur = await latestComposition(projectId);
  if (!cur) throw new Error("Project has no composition");
  const doc = cur.doc;
  const music = musicSrc ?? doc.audio.find((a) => a.kind === "music" && a.clips.length)?.clips[0]?.src;
  if (!music) throw new Error("No music in the composition: add music or pass musicSrc");
  const clip = doc.audio.flatMap((a) => a.clips).find((c) => c.src === music);
  const bm = await ensureBeatMap(projectId, music);
  // Beat times in timeline time: shifted by where the music clip starts and its trim.
  const offset = (clip?.startSec ?? 0) - (clip?.trimStartSec ?? 0);
  const beats = bm.beats.map((b) => b + offset).filter((b) => b >= 0);
  const { ops, moved } = snapTrackToBeats(doc, trackId, beats, tolSec);
  if (!ops.length) return { moved: 0, version: cur.version, bpm: bm.bpm };
  const next = applyOps(doc, ops);
  const { version } = await saveComposition(projectId, next.doc, by, `Cut on the beat (${moved} cuts, ${bm.bpm} BPM)`, next.diff);
  return { moved, version, bpm: bm.bpm };
};

/* ---------------- reference video ---------------- */

export const analyzeReferenceAsset = async (projectId: string, src: string, threshold?: number) => {
  const { row, file, meta } = await assetRow(projectId, src);
  const outDir = join(projectRoot(projectId), "analysis", row.id);
  const a = await analyzeReference(file, outDir, { threshold, withBeats: true });
  const shots = a.shots.map((s) => ({ ...s, keyframe: s.keyframe ? s.keyframe.slice(projectRoot(projectId).length + 1).replace(/\\/g, "/") : undefined }));
  await setMeta(row.id, { ...meta, reference: { ...a, shots, beats: a.beats ? { bpm: a.beats.bpm, confidence: a.beats.confidence } : undefined } });
  return { ...a, shotsAbs: a.shots, shots };
};

/* ---------------- transcripts ---------------- */

/** Stores ASR text on an asset with estimated word timings (spread over the speech between silences). */
export const storeTranscript = async (projectId: string, src: string, text: string, source: string) => {
  const { row, file, meta } = await assetRow(projectId, src);
  const durationSec = Number(meta.durationSec) || Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file])).trim());
  const silences = await detectSilences(file, 0.5).catch(() => []);
  const words = estimateWords(text, durationSec, silences);
  await setMeta(row.id, { ...meta, transcript: { text, words, source, estimated: true } });
  return { words: words.length, durationSec };
};

const transcriptWords = (meta: Record<string, unknown>): SrcWord[] => ((meta.transcript as { words?: SrcWord[] } | undefined)?.words ?? (meta.tts as { words?: SrcWord[] } | undefined)?.words ?? []) as SrcWord[];

/* ---------------- podcast → clips ---------------- */

export type ClipOptions = { count?: number; minSec?: number; maxSec?: number; width?: number; height?: number; fps?: number; captions?: boolean };

/**
 * Ranked highlight clips from a long talk: each one becomes its own variant (9:16, the virtual camera follows the
 * speaker, a hook title for the first 3 s, captions from the transcript). Returns the ranking and the variants.
 */
export const podcastToClips = async (projectId: string, src: string, o: ClipOptions = {}, by = "davin") => {
  const { file, meta } = await assetRow(projectId, src);
  const words = transcriptWords(meta);
  if (!words.length) throw new Error("This video has no transcript yet: run transcribe_media first.");
  const probe = JSON.parse(await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", file])) as { streams?: { width: number; height: number }[] };
  const srcW = probe.streams?.[0]?.width ?? 1920, srcH = probe.streams?.[0]?.height ?? 1080;
  const W = o.width ?? 1080, H = o.height ?? 1920, fps = o.fps ?? 30;
  const highlights = scoreHighlights(wordsToSegments(words), { count: o.count ?? 5, minSec: o.minSec ?? 20, maxSec: o.maxSec ?? 60 });
  const clips = [];
  for (const [i, h] of highlights.entries()) {
    const track = await trackSubject(file, h.startSec, h.durationSec, 2).catch(() => []);
    const kf = reframeKeyframes(track, { width: srcW, height: srcH }, { width: W, height: H });
    const video: Layer = { id: "clip", name: `Clip ${i + 1}`, type: "video", startSec: 0, durationSec: h.durationSec, src, trimStartSec: h.startSec, fit: "cover", volume: 1, ...(kf.length > 1 ? { keyframes: { x: kf } } : kf.length === 1 ? { transform: { x: kf[0]!.v } } : {}) };
    const hook: Layer = { id: "hook", name: "Hook", type: "text", startSec: 0, durationSec: Math.min(3, h.durationSec), box: { x: Math.round(W * 0.07), y: Math.round(H * 0.12), width: Math.round(W * 0.86), height: Math.round(H * 0.12) }, enter: { type: "pop", durationSec: 0.35 }, props: { text: h.hook, fontSize: Math.round(W / 15), color: "#FFFFFF", background: "#000000AA", align: "center", weight: 800 } };
    const lines = wordsToSegments(words.filter((w) => w.startSec >= h.startSec - 0.05 && w.endSec <= h.endSec + 0.05), 0.5, 2.5).map((s) => ({ startSec: Math.max(0, s.startSec - h.startSec), endSec: Math.min(h.durationSec, s.endSec - h.startSec), text: s.text }));
    const tracks: CompositionDoc["tracks"] = [{ id: "video", name: "Video", layers: [video] }, { id: "text", name: "Text", layers: [hook] }];
    if (o.captions !== false && lines.length) tracks.push({ id: "captions", name: "Captions", layers: [{ id: "captions", name: "Captions", type: "caption", startSec: 0, durationSec: h.durationSec, props: { lines, style: "bold" } }] });
    const doc: CompositionDoc = { id: projectId, version: 1, title: `Clip ${i + 1}: ${h.hook}`.slice(0, 80), width: W, height: H, fps, durationSec: h.durationSec, tracks, audio: [], fonts: [] } as CompositionDoc;
    const v = await createVariant(projectId, { name: `Clip ${i + 1}`, note: `score ${h.score} · ${h.reasons.join(", ")}`, doc, createdBy: by });
    clips.push({ rank: i + 1, ...h, variantId: v.id, version: v.version, reframed: kf.length > 0 });
  }
  return clips;
};

/* ---------------- dubbing ---------------- */

export type DubSegment = { startSec: number; endSec: number; source: string; text: string };

/** Step 1: source segments + translation, saved on the asset for the user to review in the app. */
export const dubPrepare = async (projectId: string, src: string, target: string, translate: (lines: string[], target: string) => Promise<string[]>) => {
  const { row, meta } = await assetRow(projectId, src);
  const words = transcriptWords(meta);
  if (!words.length) throw new Error("This video has no transcript yet: run transcribe_media first.");
  const segs = wordsToSegments(words, 0.7, 12);
  const out = await translate(segs.map((s) => s.text), target);
  if (out.length !== segs.length) throw new Error(`Translation returned ${out.length} lines for ${segs.length} segments`);
  const segments: DubSegment[] = segs.map((s, i) => ({ startSec: s.startSec, endSec: s.endSec, source: s.text, text: out[i]!.trim() }));
  await setMeta(row.id, { ...meta, dub: { target, segments, approved: false, preparedAt: new Date().toISOString() } });
  return segments;
};

/** Saves the user's reviewed lines and marks the script approved. */
export const dubApprove = async (projectId: string, src: string, edits: { index: number; text: string }[] = []) => {
  const { row, meta } = await assetRow(projectId, src);
  const dub = meta.dub as { target: string; segments: DubSegment[] } | undefined;
  if (!dub) throw new Error("Prepare the translation first (dub_prepare).");
  for (const e of edits) if (dub.segments[e.index]) dub.segments[e.index]!.text = e.text;
  await setMeta(row.id, { ...meta, dub: { ...dub, approved: true, approvedAt: new Date().toISOString() } });
  return dub.segments;
};

export type DubDeps = {
  voice: (text: string, i: number) => Promise<{ path: string; durationSec: number; words?: SrcWord[] }>;
  /** Optional: background stem (music/ambience without the original speech). */
  background?: () => Promise<string | null>;
  /** Optional: lip-sync one ≤ maxSec piece (asset:<path> video + speech) → asset:<path> of the synced video. */
  lipsync?: (videoSrc: string, audioSrc: string, durationSec: number, i: number) => Promise<string | null>;
  lipsyncMaxSec?: number;
};

const concatSpeech = async (projectId: string, parts: { file: string; atSec: number }[], durationSec: number, out: string) => {
  const inputs = parts.flatMap((p) => ["-i", p.file]);
  const delays = parts.map((p, i) => `[${i}:a]adelay=${Math.round(p.atSec * 1000)}|${Math.round(p.atSec * 1000)}[d${i}]`).join(";");
  const mix = `${delays};${parts.map((_, i) => `[d${i}]`).join("")}amix=inputs=${parts.length}:normalize=0,apad,atrim=0:${durationSec.toFixed(3)}[o]`;
  await run("ffmpeg", ["-y", "-v", "error", ...inputs, "-filter_complex", mix, "-map", "[o]", "-ar", "48000", "-ac", "2", out]);
};

/**
 * Step 2 (after approval): one voice clip per segment at its original time, the original speech replaced by the
 * background stem (or muted), optional lip-sync in ≤ 30 s pieces, and captions in the target language. Saved as a
 * new variant "Dub <lang>" so the original stays untouched.
 */
export const dubApply = async (projectId: string, src: string, deps: DubDeps, by = "davin") => {
  const { file, meta } = await assetRow(projectId, src);
  const dub = meta.dub as { target: string; segments: DubSegment[]; approved?: boolean } | undefined;
  if (!dub?.approved) throw new Error("The translation must be reviewed and approved first (dub_approve).");
  const total = Number(meta.durationSec) || Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file])).trim());
  const voices: { path: string; startSec: number; durationSec: number; slot: number; text: string; words?: SrcWord[] }[] = [];
  for (const [i, s] of dub.segments.entries()) {
    const v = await deps.voice(s.text, i);
    voices.push({ path: v.path, startSec: s.startSec, durationSec: v.durationSec, slot: s.endSec - s.startSec, text: s.text, words: v.words });
  }
  const background = deps.background ? await deps.background().catch(() => null) : null;
  const pictures: { src: string; startSec: number; durationSec: number; trimStartSec?: number }[] = [];
  let lipsynced = 0;
  if (deps.lipsync) {
    const maxSec = deps.lipsyncMaxSec ?? 30;
    // Pieces live under the assets folder so generation can read them as asset:<path>; removed afterwards.
    const work = `work/${newId("dub")}`;
    const tmp = join(assetsDir(projectId), work);
    await mkdir(tmp, { recursive: true });
    try {
      const speech = join(tmp, "speech.wav");
      await concatSpeech(projectId, voices.map((v) => ({ file: join(assetsDir(projectId), v.path), atSec: v.startSec })), total, speech);
      for (let i = 0, t = 0; t < total - 0.05; i++, t += maxSec) {
        const len = Math.min(maxSec, total - t);
        const vf = join(tmp, `v${i}.mp4`), af = join(tmp, `a${i}.wav`);
        await run("ffmpeg", ["-y", "-v", "error", "-ss", String(t), "-t", String(len), "-i", file, "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", vf]);
        await run("ffmpeg", ["-y", "-v", "error", "-ss", String(t), "-t", String(len), "-i", speech, af]);
        const out = await deps.lipsync(`asset:${work}/v${i}.mp4`, `asset:${work}/a${i}.wav`, len, i).catch(() => null);
        if (out) lipsynced++;
        pictures.push(out ? { src: out, startSec: t, durationSec: len } : { src, startSec: t, durationSec: len, trimStartSec: t });
      }
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  } else pictures.push({ src, startSec: 0, durationSec: total });

  const cur = await latestComposition(projectId);
  const base = cur?.doc;
  const W = base?.width ?? 1920, H = base?.height ?? 1080;
  const lines = voices.map((v) => ({ startSec: v.startSec, endSec: Math.min(total, v.startSec + Math.max(v.durationSec, 0.6)), text: v.text }));
  const doc: CompositionDoc = {
    id: projectId,
    version: 1,
    title: `Dub ${dub.target}`,
    width: W,
    height: H,
    fps: base?.fps ?? 30,
    durationSec: total,
    tracks: [
      { id: "video", name: "Video", layers: pictures.map((p, i) => ({ id: `pic${i}`, name: `Part ${i + 1}`, type: "video", startSec: p.startSec, durationSec: p.durationSec, src: p.src, ...(p.trimStartSec !== undefined ? { trimStartSec: p.trimStartSec } : {}), fit: "contain", volume: 0 }) as Layer) },
      { id: "captions", name: "Captions", layers: [{ id: "captions", name: "Captions", type: "caption", startSec: 0, durationSec: total, props: { lines } }] },
    ],
    audio: [
      { id: "voice", kind: "voice", name: `Voice (${dub.target})`, clips: voices.map((v) => ({ src: `asset:${v.path}`, startSec: v.startSec, durationSec: v.durationSec })) },
      ...(background ? [{ id: "bg", kind: "original" as const, name: "Background", clips: [{ src: background, startSec: 0, durationSec: total }], duckUnder: "voice", duckDb: -6 }] : []),
    ],
    fonts: [],
  } as CompositionDoc;
  const v = await createVariant(projectId, { name: `Dub ${dub.target}`, note: `${voices.length} lines${lipsynced ? `, lip-synced ${lipsynced} part(s)` : ""}`, doc, createdBy: by });
  const overruns = voices.filter((x) => x.durationSec > x.slot + 0.4).map((x) => ({ atSec: x.startSec, overBySec: Math.round((x.durationSec - x.slot) * 10) / 10, text: x.text }));
  return { variantId: v.id, version: v.version, lines: voices.length, lipsynced, background: Boolean(background), overruns };
};

export const fileSize = async (f: string) => (await stat(f)).size;
