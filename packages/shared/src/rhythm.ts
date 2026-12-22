import type { CompositionDoc } from "./composition";
import type { EditOp } from "./edit-ops";

/** Cutting to music and picking highlights (Phase 5). Pure functions; the worker measures, these decide. */

const nearest = (t: number, grid: number[]) => {
  let lo = 0, hi = grid.length - 1;
  if (hi < 0) return null;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (grid[mid]! < t) lo = mid + 1;
    else hi = mid;
  }
  const a = grid[lo]!, b = grid[lo - 1];
  return b !== undefined && Math.abs(b - t) < Math.abs(a - t) ? b : a;
};

/** Each time moves to the nearest beat when one is within `tolSec`. */
export const snapToBeats = (times: number[], beats: number[], tolSec = 0.25) =>
  times.map((t) => {
    const b = nearest(t, beats);
    return b !== null && Math.abs(b - t) <= tolSec ? b : t;
  });

/**
 * Cut points on bars for a music video: each shot lasts a whole number of bars close to `shotSec`,
 * and section changes always get a cut.
 */
export const cutsOnBars = (bars: number[], durationSec: number, shotSec = 4, sectionStarts: number[] = []) => {
  if (bars.length < 2) return [];
  const barLen = (bars[bars.length - 1]! - bars[0]!) / (bars.length - 1);
  const per = Math.max(1, Math.round(shotSec / barLen));
  const cuts = new Set<number>();
  for (let i = per; i < bars.length; i += per) if (bars[i]! < durationSec - barLen / 2) cuts.add(bars[i]!);
  for (const s of sectionStarts) {
    const b = nearest(s, bars);
    if (b !== null && b > 0 && b < durationSec - barLen / 2) cuts.add(b);
  }
  return [...cuts].sort((a, b) => a - b);
};

/**
 * Edit ops that move the cut points between back-to-back clips of one track onto beats (the clip before a cut
 * gets longer or shorter, the clip after starts on the beat). Clips keep their order; the first start stays.
 */
export const snapTrackToBeats = (doc: CompositionDoc, trackId: string, beats: number[], tolSec = 0.25): { ops: EditOp[]; moved: number } => {
  const track = doc.tracks.find((t) => t.id === trackId);
  if (!track) return { ops: [], moved: 0 };
  const layers = [...track.layers].sort((a, b) => a.startSec - b.startSec);
  const ops: EditOp[] = [];
  let moved = 0;
  for (let i = 1; i < layers.length; i++) {
    const prev = layers[i - 1]!, cur = layers[i]!;
    const cut = cur.startSec;
    if (Math.abs(prev.startSec + prev.durationSec - cut) > 0.05) continue; // not back to back
    const [to] = snapToBeats([cut], beats, tolSec);
    if (to === undefined || Math.abs(to - cut) < 1 / doc.fps || to <= prev.startSec + 0.2 || to >= cur.startSec + cur.durationSec - 0.2) continue;
    ops.push({ op: "update", id: prev.id, patch: { durationSec: Math.round((to - prev.startSec) * 1000) / 1000 } });
    ops.push({ op: "update", id: cur.id, patch: { startSec: to, durationSec: Math.round((cur.startSec + cur.durationSec - to) * 1000) / 1000, trimStartSec: Math.max(0, (cur.trimStartSec ?? 0) + (to - cut)) } });
    moved++;
  }
  return { ops, moved };
};

/* ---------------- podcast → clips ---------------- */

export type Segment = { startSec: number; endSec: number; text: string; speaker?: string };
export type Highlight = { startSec: number; endSec: number; durationSec: number; score: number; reasons: string[]; hook: string; text: string };

const HOOK_WORDS = [
  "why", "how", "secret", "mistake", "never", "always", "truth", "nobody", "best", "worst", "stop", "biggest", "actually", "money", "free",
  "ហេតុអ្វី", "យ៉ាងម៉េច", "របៀប", "អាថ៌កំបាំង", "កំហុស", "កុំ", "ការពិត", "គ្មាននរណា", "ល្អបំផុត", "អាក្រក់បំផុត", "ប្រាក់", "ឥតគិតថ្លៃ", "សំខាន់",
];
const EMOTION = ["love", "hate", "crazy", "amazing", "shocked", "scared", "happy", "sad", "ស្រលាញ់", "ភ្ញាក់ផ្អើល", "ខ្លាច", "សប្បាយ", "សោកសៅ", "អស្ចារ្យ"];

const sentenceEnd = (t: string) => /[.!?។៕…]\s*$/.test(t.trim());

/** Scores 1 window of consecutive segments. */
const scoreWindow = (segs: Segment[], minSec: number, maxSec: number, before?: Segment) => {
  const text = segs.map((s) => s.text).join(" ").trim();
  const dur = segs[segs.length - 1]!.endSec - segs[0]!.startSec;
  const lower = text.toLowerCase();
  const first = segs[0]!.text.toLowerCase();
  const reasons: string[] = [];
  let score = 0;
  const hookHits = HOOK_WORDS.filter((w) => first.includes(w)).length;
  if (hookHits || /[?？]/.test(segs[0]!.text)) {
    score += 3 + hookHits + (/[?？]/.test(segs[0]!.text) ? 1.5 : 0);
    reasons.push("strong opening line");
  }
  // Starting on the answer right after a question loses the context.
  if (before && /[?？]\s*$/.test(before.text) && before.startSec >= segs[0]!.startSec - 15) {
    score -= 3;
    reasons.push("starts on an answer");
  }
  const emo = EMOTION.filter((w) => lower.includes(w)).length;
  if (emo) {
    score += emo * 1.5;
    reasons.push("emotion");
  }
  if (/\d/.test(text)) {
    score += 1;
    reasons.push("numbers / specifics");
  }
  if (sentenceEnd(segs[segs.length - 1]!.text)) {
    score += 2;
    reasons.push("ends on a full sentence");
  }
  const speakers = new Set(segs.map((s) => s.speaker).filter(Boolean));
  if (speakers.size === 2) {
    score += 0.5;
    reasons.push("exchange");
  }
  const gaps = segs.slice(1).reduce((m, s, i) => Math.max(m, s.startSec - segs[i]!.endSec), 0);
  if (gaps > 1.5) score -= 2;
  const ideal = (minSec + maxSec) / 2;
  score += 2 - Math.abs(dur - ideal) / ideal;
  const wps = text.split(/\s+/).length / Math.max(1, dur);
  if (wps > 2.2) {
    score += 0.5;
    reasons.push("energetic pace");
  }
  return { text, dur, score: Math.round(score * 100) / 100, reasons };
};

/** Group timed words into sentence-like segments (punctuation, or a pause longer than `gapSec`, or `maxSec`). */
export const wordsToSegments = (words: { text: string; startSec: number; endSec: number; speaker?: string }[], gapSec = 0.8, maxSec = 15): Segment[] => {
  const out: Segment[] = [];
  let cur: Segment | null = null;
  for (const w of [...words].sort((a, b) => a.startSec - b.startSec)) {
    if (cur && (w.startSec - cur.endSec > gapSec || w.endSec - cur.startSec > maxSec || (w.speaker && w.speaker !== cur.speaker))) {
      out.push(cur);
      cur = null;
    }
    const c = cur as Segment | null;
    cur = c ? { ...c, endSec: w.endSec, text: `${c.text}${/[\u1780-\u17FF]$/.test(c.text) && /^[\u1780-\u17FF]/.test(w.text) ? "" : " "}${w.text}` } : { startSec: w.startSec, endSec: w.endSec, text: w.text, speaker: w.speaker };
    if (/[.!?។៕…]$/.test(w.text)) {
      out.push(cur);
      cur = null;
    }
  }
  if (cur) out.push(cur);
  return out;
};

/** Top `count` non-overlapping self-contained moments of `minSec`–`maxSec`, best first, each with a hook title. */
export const scoreHighlights = (segments: Segment[], o: { count?: number; minSec?: number; maxSec?: number } = {}): Highlight[] => {
  const count = o.count ?? 5, minSec = o.minSec ?? 20, maxSec = o.maxSec ?? 60;
  const segs = [...segments].filter((s) => s.text.trim()).sort((a, b) => a.startSec - b.startSec);
  const cands: Highlight[] = [];
  for (let i = 0; i < segs.length; i++) {
    // Start only at a sentence start (previous segment ended a sentence, or the first one).
    if (i > 0 && !sentenceEnd(segs[i - 1]!.text)) continue;
    for (let j = i; j < segs.length; j++) {
      const dur = segs[j]!.endSec - segs[i]!.startSec;
      if (dur > maxSec) break;
      if (dur < minSec) continue;
      const w = scoreWindow(segs.slice(i, j + 1), minSec, maxSec, segs[i - 1]);
      const hook = segs[i]!.text.trim().replace(/\s+/g, " ").slice(0, 60);
      cands.push({ startSec: segs[i]!.startSec, endSec: segs[j]!.endSec, durationSec: Math.round(w.dur * 100) / 100, score: w.score, reasons: w.reasons, hook, text: w.text });
    }
  }
  cands.sort((a, b) => b.score - a.score || a.startSec - b.startSec);
  const out: Highlight[] = [];
  for (const c of cands) {
    if (out.length >= count) break;
    if (out.some((x) => c.startSec < x.endSec && x.startSec < c.endSec)) continue;
    out.push(c);
  }
  return out;
};

/* ---------------- 9:16 reframe that follows the subject ---------------- */

/**
 * Keyframes for the `x` transform of a cover-fitted source layer so a 16:9 shot reframed to 9:16 keeps the
 * subject in view. `track` gives the subject's horizontal centre (0–1 of the source width) over time. Smoothed
 * (dead zone + easing) so the virtual camera does not jitter.
 */
export const reframeKeyframes = (track: { t: number; cx: number }[], src: { width: number; height: number }, out: { width: number; height: number }, o: { deadZone?: number; maxSpeed?: number } = {}) => {
  const scaledW = src.width * (out.height / src.height);
  const maxShift = Math.max(0, (scaledW - out.width) / 2);
  if (!track.length || maxShift === 0) return [];
  const dead = o.deadZone ?? 0.06;
  const maxSpeed = (o.maxSpeed ?? 0.35) * scaledW; // px per second
  const pts = [...track].sort((a, b) => a.t - b.t);
  const kf: { t: number; v: number; ease: "easeInOut" }[] = [];
  let cur = pts[0]!.cx;
  let lastT = pts[0]!.t;
  const toX = (cx: number) => Math.round(Math.max(-maxShift, Math.min(maxShift, (0.5 - cx) * scaledW)));
  kf.push({ t: Math.max(0, lastT), v: toX(cur), ease: "easeInOut" });
  for (const p of pts.slice(1)) {
    if (Math.abs(p.cx - cur) < dead) continue;
    const dt = Math.max(0.001, p.t - lastT);
    const step = Math.sign(p.cx - cur) * Math.min(Math.abs(p.cx - cur), (maxSpeed * dt) / scaledW);
    cur += step;
    lastT = p.t;
    kf.push({ t: Math.round(p.t * 1000) / 1000, v: toX(cur), ease: "easeInOut" });
  }
  return kf;
};
