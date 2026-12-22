import { describe, expect, it } from "vitest";
import type { CompositionDoc } from "./composition";
import { applyOps } from "./edit-ops";
import { cutsOnBars, reframeKeyframes, scoreHighlights, snapToBeats, snapTrackToBeats } from "./rhythm";

const beats = Array.from({ length: 40 }, (_, i) => i * 0.5);
const bars = beats.filter((_, i) => i % 4 === 0);

describe("cutting to music", () => {
  it("snaps times within tolerance only", () => {
    expect(snapToBeats([1.1, 2.4, 3.0], beats, 0.15)).toEqual([1.0, 2.5, 3.0]);
    expect(snapToBeats([1.25], beats, 0.1)).toEqual([1.25]);
  });

  it("cuts on bars, plus at section changes", () => {
    const c = cutsOnBars(bars, 19.5, 4, [7.9]);
    expect(c).toEqual([4, 8, 12, 16]);
    expect(cutsOnBars(bars, 19.5, 2, [])).toContain(2);
  });

  it("moves back-to-back clip boundaries onto beats", () => {
    const doc = {
      id: "d", version: 1, title: "", width: 1080, height: 1920, fps: 30, durationSec: 9, fonts: [], audio: [],
      tracks: [{ id: "shots", name: "Shots", layers: [
        { id: "a", name: "a", type: "video", startSec: 0, durationSec: 2.9, src: "x" },
        { id: "b", name: "b", type: "video", startSec: 2.9, durationSec: 3.2, src: "y" },
        { id: "c", name: "c", type: "video", startSec: 6.1, durationSec: 2.9, src: "z" },
      ] }],
    } as unknown as CompositionDoc;
    const { ops, moved } = snapTrackToBeats(doc, "shots", beats, 0.25);
    expect(moved).toBe(2);
    const out = applyOps(doc, ops).doc.tracks[0]!.layers;
    expect(out.map((l) => l.startSec)).toEqual([0, 3, 6]);
    expect(out[1]!.trimStartSec).toBeCloseTo(0.1, 5);
    expect(out[2]!.durationSec).toBeCloseTo(3, 5);
  });
});

describe("podcast highlights", () => {
  const segs = [
    { startSec: 0, endSec: 8, text: "Welcome back to the show, today we talk about farming." },
    { startSec: 8, endSec: 18, text: "So I started with a small plot near Battambang." },
    { startSec: 18, endSec: 26, text: "Why do most compost piles fail?" },
    { startSec: 26, endSec: 38, text: "The biggest mistake is too much water, the pile goes sour." },
    { startSec: 38, endSec: 50, text: "Keep it like a squeezed sponge and turn it every 3 days." },
    { startSec: 50, endSec: 60, text: "Then you get rich soil in 6 weeks." },
    { startSec: 60, endSec: 75, text: "anyway the weather was" },
    { startSec: 75, endSec: 90, text: "ok let us take a break." },
  ];
  it("ranks the self-contained, hooky moment first and never overlaps clips", () => {
    const h = scoreHighlights(segs, { count: 3, minSec: 20, maxSec: 45 });
    expect(h[0]!.startSec).toBe(18);
    expect(h[0]!.hook).toMatch(/^Why do most compost/);
    expect(h[0]!.reasons).toContain("strong opening line");
    for (let i = 0; i < h.length; i++) for (let j = i + 1; j < h.length; j++) expect(h[i]!.endSec <= h[j]!.startSec || h[j]!.endSec <= h[i]!.startSec).toBe(true);
    // Never starts mid-sentence.
    expect(h.some((x) => x.startSec === 75)).toBe(false);
  });
  it("handles Khmer hook words", () => {
    const h = scoreHighlights([{ startSec: 0, endSec: 12, text: "ថ្ងៃនេះអាកាសធាតុល្អ។" }, { startSec: 12, endSec: 30, text: "ហេតុអ្វីបានជាជីកំប៉ុសខូច? កំហុសធំគឺទឹកច្រើនពេក។" }, { startSec: 30, endSec: 40, text: "ត្រូវត្រឡប់វាជារៀងរាល់ ៣ ថ្ងៃ។" }], { count: 1, minSec: 15, maxSec: 35 });
    expect(h[0]!.startSec).toBe(12);
  });
});

describe("reframe", () => {
  it("follows the subject within the frame limits, smoothly", () => {
    const track = Array.from({ length: 9 }, (_, i) => ({ t: i * 0.5, cx: 0.2 + i * 0.075 }));
    const kf = reframeKeyframes(track, { width: 1920, height: 1080 }, { width: 1080, height: 1920 });
    const max = (1920 * (1920 / 1080) - 1080) / 2;
    expect(kf[0]!.v).toBeGreaterThan(0); // subject on the left → picture moves right
    expect(kf[kf.length - 1]!.v).toBeLessThan(0);
    expect(kf.every((k) => Math.abs(k.v) <= max)).toBe(true);
    expect(reframeKeyframes([{ t: 0, cx: 0.5 }, { t: 1, cx: 0.52 }], { width: 1920, height: 1080 }, { width: 1080, height: 1920 })).toHaveLength(1); // dead zone
  });
});
