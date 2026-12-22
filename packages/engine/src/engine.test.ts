import { describe, expect, it } from "vitest";
import { makeDemoComposition, dbToGain } from "@kvaos/shared";
import { clipGain, duckAmount } from "./audio";
import { layerStyle } from "./animation";

describe("audio mix", () => {
  const doc = makeDemoComposition();
  doc.audio[0]!.clips[0]!.durationSec = 9.5; // voice 1.0 → 10.5 s
  const music = doc.audio[1]!;
  const clip = music.clips[0]!;

  it("ducks music fully while the voice plays and not at all well before it", () => {
    expect(duckAmount(doc, music, 0.2)).toBe(0);
    expect(duckAmount(doc, music, 5)).toBe(1);
    expect(duckAmount(doc, music, 0.85)).toBeCloseTo(0.5, 5); // 0.3 s attack ramp
    expect(duckAmount(doc, music, 11)).toBe(0);
  });

  it("applies track gain, fades and ducking", () => {
    const unducked = clipGain(doc, music, clip, 1.0 - 0.31); // after fade-in? fade-in is 1 s
    expect(unducked).toBeLessThan(dbToGain(-8));
    const mid = clipGain(doc, music, clip, 5);
    expect(mid).toBeCloseTo(dbToGain(-8 - 12), 5);
    // 10.9 s: voice released (10.5 + 0.3), music is in its 1.5 s fade-out (starts at 10.5).
    const freeAfterVoice = clipGain(doc, music, clip, 10.9);
    expect(freeAfterVoice).toBeCloseTo(dbToGain(-8) * ((12 - 10.9) / 1.5), 5);
    expect(clipGain(doc, music, clip, 12)).toBe(0); // end of fade-out
  });

  it("silences muted tracks", () => {
    expect(clipGain(doc, { ...music, muted: true }, clip, 5)).toBe(0);
  });
});

describe("layer animation", () => {
  const layer = {
    id: "x",
    name: "",
    type: "shape" as const,
    startSec: 0,
    durationSec: 4,
    enter: { type: "slideUp" as const, durationSec: 0.5 },
    exit: { type: "fade" as const, durationSec: 0.5 },
  };
  it("enters from below and fully settles", () => {
    expect(layerStyle(layer, 0).opacity).toBe(0);
    expect(String(layerStyle(layer, 0).transform)).toContain("translate(0px, 40px)");
    expect(layerStyle(layer, 1).opacity).toBe(1);
    expect(String(layerStyle(layer, 1).transform)).toContain("translate(0px, 0px)");
  });
  it("fades out at the end", () => {
    expect(layerStyle(layer, 3.75).opacity).toBeCloseTo(1 - Math.pow(0.5, 3), 5);
    expect(layerStyle(layer, 4).opacity).toBe(0);
  });
  it("uses keyframes in seconds", () => {
    const k = { ...layer, enter: undefined, exit: undefined, keyframes: { x: [{ t: 0, v: 0 }, { t: 2, v: 200, ease: "linear" as const }] } };
    expect(String(layerStyle(k, 1).transform)).toContain("translate(100px");
  });
});
