import { describe, expect, it } from "vitest";
import {
  ALL_UPLOAD_EXTENSIONS,
  detectDurationMinutes,
  estimateLongVideo,
  normalizeDigits,
} from "./long-video";

describe("long-video helper", () => {
  it("normalizes Khmer digits", () => {
    expect(normalizeDigits("១៥ នាទី")).toBe("15 នាទី");
    expect(normalizeDigits("៣០")).toBe("30");
  });

  it("detects durations in English and Khmer prompts", () => {
    expect(detectDurationMinutes("Make a 5 min explainer")).toBe(5);
    expect(detectDurationMinutes("Create a 15 minutes documentary")).toBe(15);
    expect(detectDurationMinutes("Video 5-10 min about farming")).toBe(10);
    expect(detectDurationMinutes("ធ្វើវីដេអូ ១៥ នាទី")).toBe(15);
    expect(detectDurationMinutes("វីដេអូ ៥ ដល់ ២០ នាទី")).toBe(20);
    expect(detectDurationMinutes("កន្លះម៉ោង")).toBe(30);
    expect(detectDurationMinutes("Make a half hour course")).toBe(30);
    expect(detectDurationMinutes("1 hour movie")).toBe(60);
    expect(detectDurationMinutes("Quick intro promo")).toBeNull();
    expect(detectDurationMinutes("0 minutes")).toBeNull();
  });

  it("computes warning levels and scales estimates with duration and prompt size", () => {
    const short = estimateLongVideo(3, 100);
    expect(short.isLong).toBe(false);
    expect(short.level).toBe("none");

    const warn = estimateLongVideo(5, 200);
    expect(warn.isLong).toBe(true);
    expect(warn.overLimit).toBe(false);
    expect(warn.level).toBe("warn");

    const high = estimateLongVideo(20, 10_000, 20_000);
    expect(high.isLong).toBe(true);
    expect(high.overLimit).toBe(false);
    expect(high.level).toBe("high");
    expect(high.estTokensMax).toBeGreaterThan(warn.estTokensMax);
    expect(high.estCreditsAiVideoMax).toBeGreaterThan(high.estCreditsMotionMax);

    const exact30 = estimateLongVideo(30);
    expect(exact30.overLimit).toBe(false);
    expect(exact30.level).toBe("high");

    const over = estimateLongVideo(45);
    expect(over.overLimit).toBe(true);
    expect(over.level).toBe("over");
  });

  it("includes expected media and document extensions", () => {
    for (const ext of [".txt", ".md", ".pdf", ".srt", ".vtt", ".csv", ".json", ".png", ".jpg", ".mp4", ".mov", ".mp3", ".wav"]) {
      expect(ALL_UPLOAD_EXTENSIONS).toContain(ext);
    }
  });
});
