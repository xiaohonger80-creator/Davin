import { describe, expect, it } from "vitest";
import { applyOps } from "./edit-ops";
import type { CompositionDoc } from "./composition";
import { annotate, estimateWords, isFiller, silenceCuts, splitText, toTimeline, wordsToRanges } from "./transcript";

const vlog = (durationSec: number): CompositionDoc => ({
  id: "p",
  version: 1,
  title: "vlog",
  width: 1920,
  height: 1080,
  fps: 30,
  durationSec,
  tracks: [
    { id: "main", name: "", layers: [{ id: "v1", name: "", type: "video", src: "asset:uploads/vlog.mp4", startSec: 0, durationSec }] },
    { id: "titles", name: "", layers: [{ id: "title", name: "", type: "text", startSec: 0, durationSec: 3, props: { text: "Hi" } }] },
  ],
  audio: [],
  fonts: [],
});

describe("transcript editing", () => {
  it("splits Khmer text without breaking letters from their vowel signs", () => {
    const w = splitText("ជីកំប៉ុស្តជួយឱ្យដីមានជីជាតិ។ Hello world");
    expect(w.join("")).toBe("ជីកំប៉ុស្តជួយឱ្យដីមានជីជាតិ។Helloworld");
    expect(w.findIndex((x) => x.endsWith("។"))).toBe(w.indexOf("Hello") - 1); // sentence end kept on the last Khmer word
    for (const x of w) expect(/^[\u17B6-\u17D3]/u.test(x)).toBe(false);
  });

  it("estimates word times inside speech segments only", () => {
    const words = estimateWords("one two three four", 5, [{ startSec: 2, endSec: 3 }]);
    expect(words).toHaveLength(4);
    expect(words[0]!.startSec).toBe(0);
    expect(words[3]!.endSec).toBeCloseTo(5, 5);
    for (const w of words) expect(w.startSec >= 2 && w.endSec <= 3 && w.endSec > w.startSec).toBe(false);
  });

  it("maps to timeline time, marks fillers and repeated takes", () => {
    const src = ["so", "um", "the", "rice", "grows", "the", "rice", "grows", "fast"].map((text, i) => ({ text, startSec: 10 + i * 0.5, endSec: 10.4 + i * 0.5 }));
    const tl = annotate(toTimeline(src, { id: "v1", startSec: 2, trimStartSec: 10, durationSec: 100, playbackRate: 2 }));
    expect(tl[0]).toMatchObject({ startSec: 2, endSec: 2.2, itemId: "v1" });
    expect(tl.filter((w) => w.filler).map((w) => w.text)).toEqual(["um"]);
    expect(tl.filter((w) => w.repeat).map((w) => w.text)).toEqual(["the", "rice", "grows"]);
    expect(isFiller("អឺ")).toBe(true);
  });

  it("deleting a sentence removes exactly that range (±1 frame)", () => {
    const doc = vlog(20);
    const sentence = [
      { startSec: 5.01, endSec: 5.4 },
      { startSec: 5.45, endSec: 6.0 },
      { startSec: 6.05, endSec: 7.52 },
    ];
    const ranges = wordsToRanges(sentence, doc.fps);
    expect(ranges).toEqual([{ startSec: 5, endSec: 7.533333333333333 }]);
    const { doc: out } = applyOps(doc, [{ op: "ripple_delete", ranges }]);
    const cut = 20 - out.durationSec;
    expect(Math.abs(cut - (7.52 - 5.01))).toBeLessThanOrEqual(1 / 30 + 1e-6);
    const pieces = out.tracks[0]!.layers;
    expect(pieces).toHaveLength(2);
    expect(pieces[1]!.startSec).toBeCloseTo(5, 5);
    expect(pieces[1]!.trimStartSec).toBeCloseTo(7.533333, 4); // the next frame of source after the cut
  });

  it("removes all silences over 0.7 s from a 5-minute vlog in one edit", () => {
    const doc = vlog(300);
    // a silence of 0.5–2 s every 10 s
    const silences = Array.from({ length: 30 }, (_, k) => ({ startSec: k * 10 + 4, endSec: k * 10 + 4 + 0.5 + (k % 4) * 0.5 }));
    const cuts = silenceCuts(silences, 0.7, doc.fps);
    expect(cuts.length).toBe(silences.filter((s) => s.endSec - s.startSec >= 0.7).length);
    const removed = cuts.reduce((n, r) => n + r.endSec - r.startSec, 0);
    const { doc: out, diff } = applyOps(doc, [{ op: "ripple_delete", ranges: cuts }], "Remove silences over 0.7 s");
    expect(out.durationSec).toBeCloseTo(300 - removed, 3);
    expect(out.tracks[0]!.layers).toHaveLength(cuts.length + 1);
    // the title (0–3 s) is before every cut: untouched
    expect(out.tracks[1]!.layers[0]).toMatchObject({ startSec: 0, durationSec: 3 });
    expect(diff.summary).toMatch(/^Remove silences over 0\.7 s/);
    // the pieces are contiguous and play source in order
    const ls = out.tracks[0]!.layers;
    for (let i = 1; i < ls.length; i++) {
      expect(ls[i]!.startSec).toBeCloseTo(ls[i - 1]!.startSec + ls[i - 1]!.durationSec, 5);
      expect(ls[i]!.trimStartSec!).toBeGreaterThan(ls[i - 1]!.trimStartSec ?? 0);
    }
  });
});
