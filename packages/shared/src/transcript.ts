/**
 * Word-timed transcripts for editing (Phase 3 transcript panel). Pure functions: the web app supplies source words
 * (from TTS word boundaries, an ASR result, or an estimate from the TTS text + detected speech segments) and these
 * map them to timeline time, mark fillers, find repeated takes and turn selections into ripple-delete ranges.
 */

export type SrcWord = { text: string; startSec: number; endSec: number };
export type Range = { startSec: number; endSec: number };
export type TimelineWord = SrcWord & { i: number; itemId: string; filler?: boolean; repeat?: boolean; sentence: number };

/** Khmer and English fillers (lower-case, no punctuation). */
export const FILLERS_KM = ["អឺ", "អឹម", "អ៊ឹម", "អេ", "ហ្នឹង", "ចឹង", "អញ្ចឹង", "គឺថា", "ដូចថា", "អ៊ើ", "ហឺ"];
export const FILLERS_EN = ["um", "uh", "uhm", "umm", "er", "erm", "ah", "hmm", "like", "you know", "i mean", "sort of", "kind of", "basically", "actually"];
const FILLER_SET = new Set([...FILLERS_KM, ...FILLERS_EN]);
const norm = (s: string) => s.toLowerCase().replace(/[\s.,!?;:"'“”‘’()[\]។៕៖ៗ…-]+/g, " ").trim();
export const isFiller = (w: string) => FILLER_SET.has(norm(w));

/** Khmer has no spaces between words: split on spaces and Khmer punctuation, then long runs into ~8-char chunks. */
export const splitText = (text: string): string[] => {
  const parts = text.split(/(\s+|[។៕៖!?,.])/u).filter((p) => p.trim());
  const out: string[] = [];
  for (const p of parts) {
    // punctuation stays on the word before it (it marks sentence ends for the transcript)
    if (/^[។៕៖!?,.]$/u.test(p.trim())) {
      if (out.length) out[out.length - 1] += p.trim();
      continue;
    }
    if (/[\u1780-\u17FF]/u.test(p) && p.length > 12) {
      // keep combining marks with their base letter (never cut before a dependent sign)
      let cur = "";
      for (const ch of Array.from(p)) {
        const dependent = /[\u17B6-\u17D3\u17DD]/u.test(ch);
        if (cur.length >= 8 && !dependent) {
          out.push(cur);
          cur = "";
        }
        cur += ch;
      }
      if (cur) out.push(cur);
    } else out.push(p.trim());
  }
  return out;
};

/**
 * Estimate word times when the provider gave none: spread the words over the speech segments (the gaps between
 * silences), in proportion to their character length.
 */
export const estimateWords = (text: string, durationSec: number, silences: Range[]): SrcWord[] => {
  const words = splitText(text);
  if (!words.length || durationSec <= 0) return [];
  const speech: Range[] = [];
  let t = 0;
  for (const s of [...silences].sort((a, b) => a.startSec - b.startSec)) {
    if (s.startSec > t + 0.05) speech.push({ startSec: t, endSec: s.startSec });
    t = Math.max(t, s.endSec);
  }
  if (durationSec > t + 0.05) speech.push({ startSec: t, endSec: durationSec });
  const total = speech.reduce((n, r) => n + r.endSec - r.startSec, 0) || durationSec;
  const chars = words.reduce((n, w) => n + w.length, 0);
  const out: SrcWord[] = [];
  let seg = 0;
  let pos = speech[0]?.startSec ?? 0;
  for (const w of words) {
    let need = (w.length / chars) * total;
    const start = pos;
    while (need > 1e-9 && seg < speech.length) {
      const room = speech[seg]!.endSec - pos;
      if (need <= room + 1e-9) {
        pos += need;
        need = 0;
      } else {
        need -= room;
        seg++;
        pos = speech[seg]?.startSec ?? durationSec;
      }
    }
    out.push({ text: w, startSec: start, endSec: Math.min(pos, durationSec) });
  }
  return out;
};

/** Map source-time words of one placed clip to timeline time (trim, speed, clip window). */
export const toTimeline = (
  words: SrcWord[],
  clip: { id: string; startSec: number; trimStartSec?: number; durationSec?: number; playbackRate?: number },
): Array<SrcWord & { itemId: string }> => {
  const rate = clip.playbackRate ?? 1;
  const trim = clip.trimStartSec ?? 0;
  const end = clip.durationSec ?? Infinity;
  const out: Array<SrcWord & { itemId: string }> = [];
  for (const w of words) {
    const s = (w.startSec - trim) / rate;
    const e = (w.endSec - trim) / rate;
    if (e <= 0 || s >= end) continue;
    out.push({ text: w.text, startSec: clip.startSec + Math.max(0, s), endSec: clip.startSec + Math.min(end, e), itemId: clip.id });
  }
  return out;
};

/** Number the words, mark fillers, sentences, and repeated takes (the same 3+ words said again soon after). */
export const annotate = (words: Array<SrcWord & { itemId: string }>): TimelineWord[] => {
  const sorted = [...words].sort((a, b) => a.startSec - b.startSec);
  let sentence = 0;
  const out: TimelineWord[] = sorted.map((w, i) => {
    const prev = sorted[i - 1];
    if (prev && (/[។៕?!.]$/u.test(prev.text) || w.startSec - prev.endSec > 1.2)) sentence++;
    return { ...w, i, sentence, filler: isFiller(w.text) || undefined };
  });
  // Repeated takes: a run of N≥3 words that is repeated right after → the first run is the false start.
  const key = (k: number, n: number) => out.slice(k, k + n).map((w) => norm(w.text)).join(" ");
  for (let k = 0; k < out.length; k++)
    for (let n = 6; n >= 3; n--) {
      if (k + 2 * n > out.length) continue;
      if (key(k, n) === key(k + n, n) && out[k + n]!.startSec - out[k + n - 1]!.endSec < 2) {
        for (let j = k; j < k + n; j++) out[j]!.repeat = true;
        break;
      }
    }
  return out;
};

/** Merge word ranges into frame-snapped delete ranges (adjacent words join; tiny gaps between them are included). */
export const wordsToRanges = (words: Array<Pick<SrcWord, "startSec" | "endSec">>, fps: number, joinGapSec = 0.15): Range[] => {
  const snapF = (t: number) => Math.round(t * fps) / fps;
  const sorted = [...words].sort((a, b) => a.startSec - b.startSec);
  const out: Range[] = [];
  for (const w of sorted) {
    const r = { startSec: snapF(w.startSec), endSec: snapF(w.endSec) };
    if (r.endSec <= r.startSec) continue;
    const last = out[out.length - 1];
    if (last && r.startSec - last.endSec <= joinGapSec) last.endSec = Math.max(last.endSec, r.endSec);
    else out.push(r);
  }
  return out;
};

/**
 * Silences to remove, in timeline time: keep `padSec` of air on both sides so speech does not sound clipped.
 * `silences` are timeline ranges; returns only those still longer than `minSec` after padding.
 */
export const silenceCuts = (silences: Range[], minSec: number, fps: number, padSec = 0.12): Range[] =>
  silences
    .filter((s) => s.endSec - s.startSec >= minSec)
    .map((s) => ({ startSec: Math.round((s.startSec + padSec) * fps) / fps, endSec: Math.round((s.endSec - padSec) * fps) / fps }))
    .filter((r) => r.endSec - r.startSec >= 1 / fps);
