import { describe, expect, it } from "vitest";
import {
  toFrames,
  durationFrames,
  sampleKeyframes,
  validateComposition,
  makeDemoComposition,
  insertKhmerBreaks,
  normalizeKhmer,
  toKhmerDigits,
  RENDER_TIERS,
  tierScale,
} from "./index";

describe("time conversion (seconds are the source of truth)", () => {
  it("keeps the same wall-clock time at any fps", () => {
    for (const s of [0, 0.5, 1.25, 3, 11.9]) {
      expect(toFrames(s, 30) / 30).toBeCloseTo(s, 1);
      expect(toFrames(s, 60) / 60).toBeCloseTo(s, 1);
      expect(toFrames(s, 120) / 120).toBeCloseTo(s, 2);
    }
  });
  it("a 12 s composition lasts 12 s at 30, 60 and 120 fps", () => {
    expect(durationFrames(12, 30)).toBe(360);
    expect(durationFrames(12, 60)).toBe(720);
    expect(durationFrames(12, 120)).toBe(1440);
  });
  it("never returns a zero-length duration", () => {
    expect(durationFrames(0.001, 30)).toBe(1);
  });
});

describe("keyframes", () => {
  const kf = [
    { t: 0, v: 0 },
    { t: 1, v: 100, ease: "linear" as const },
  ];
  it("interpolates and clamps", () => {
    expect(sampleKeyframes(kf, -1, 5)).toBe(0);
    expect(sampleKeyframes(kf, 0.5, 5)).toBeCloseTo(50);
    expect(sampleKeyframes(kf, 2, 5)).toBe(100);
    expect(sampleKeyframes([], 1, 7)).toBe(7);
  });
});

describe("composition schema", () => {
  it("accepts the demo composition", () => {
    const r = validateComposition(makeDemoComposition());
    expect(r.ok).toBe(true);
  });
  it("reports readable errors", () => {
    const bad = makeDemoComposition();
    (bad.tracks[0]!.layers[0] as { startSec: unknown }).startSec = "x";
    const r = validateComposition(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toContain("tracks.0.layers.0.startSec");
  });
  it("rejects duplicate layer ids and missing sources", () => {
    const bad = makeDemoComposition();
    bad.tracks[1]!.layers[0]!.id = "L01_bg";
    delete bad.tracks[1]!.layers[0]!.src;
    const r = validateComposition(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.join("\n")).toContain("duplicate layer id");
      expect(r.errors.join("\n")).toContain("required for video layers");
    }
  });
  it("rejects ducking under a missing track", () => {
    const bad = makeDemoComposition();
    bad.audio[1]!.duckUnder = "nope";
    expect(validateComposition(bad).ok).toBe(false);
  });
});

describe("khmer helpers", () => {
  it("keeps text identical apart from break hints", () => {
    const text = "សួស្តី ពិភពលោក ការស្រាវជ្រាវ";
    const broken = insertKhmerBreaks(text);
    expect(broken.replace(/\u200B/g, "")).toBe(normalizeKhmer(text));
  });
  it("converts digits", () => {
    expect(toKhmerDigits("2024")).toBe("២០២៤");
  });
});

describe("tiers", () => {
  it("maps 1920x1080 design to the tier size", () => {
    expect(tierScale(RENDER_TIERS.draft, 1920, 1080)).toBe(0.5);
    expect(tierScale(RENDER_TIERS.social, 1920, 1080)).toBe(1);
    expect(tierScale(RENDER_TIERS.uhd, 1920, 1080)).toBe(2);
    expect(tierScale(RENDER_TIERS.social, 1080, 1920)).toBe(1);
  });
});
