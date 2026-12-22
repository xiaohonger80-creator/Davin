import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { analyzeReference, detectBeats, detectSceneCuts, trackSubject } from "./analysis";

const TMP = mkdtempSync(join(tmpdir(), "kvaos-ana-"));
const CLICKS = join(TMP, "clicks120.wav");
const CUTS = join(TMP, "cuts.mp4");
const MOVER = join(TMP, "mover.mp4");
const ff = (...a: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);

beforeAll(() => {
  // 120 BPM: a kick every 0.5 s, accented every 2 s (bar), with a soft pad underneath.
  ff("-f", "lavfi", "-i", "aevalsrc='0.9*sin(2*PI*90*t)*exp(-30*mod(t,0.5))*(1+0.6*lt(mod(t,2),0.5))+0.05*sin(2*PI*220*t)':s=22050:d=24", CLICKS);
  ff("-f", "lavfi", "-i", "color=c=red:s=320x180:r=25:d=2", "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=25:d=2", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=25:d=2", "-filter_complex", "[0][1][2]concat=n=3:v=1:a=0", "-pix_fmt", "yuv420p", CUTS);
  ff("-f", "lavfi", "-i", "color=c=0x203040:s=320x180:r=25:d=4", "-f", "lavfi", "-i", "color=c=0xE0AC69:s=40x50:r=25:d=4", "-filter_complex", "[0][1]overlay=x='20+t*60':y=40", "-pix_fmt", "yuv420p", MOVER);
}, 60_000);

describe("media analysis", () => {
  it("finds 120 BPM, beats every 0.5 s and bars every 2 s", async () => {
    const m = await detectBeats(CLICKS);
    expect(Math.abs(m.bpm - 120)).toBeLessThan(2);
    const gaps = m.beats.slice(1).map((b, i) => b - m.beats[i]!);
    const median = gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)]!;
    expect(median).toBeCloseTo(0.5, 1);
    expect(m.bars.length).toBeGreaterThanOrEqual(10);
    // Downbeats land on the accented beats (multiples of 2 s, within ~60 ms).
    const off = m.bars.slice(1, 6).map((b) => Math.abs(b - Math.round(b / 2) * 2));
    expect(Math.max(...off)).toBeLessThan(0.07);
  }, 60_000);

  it("finds the two hard cuts and builds a shot list with pacing", async () => {
    const { cuts } = await detectSceneCuts(CUTS);
    expect(cuts).toHaveLength(2);
    expect(cuts[0]).toBeCloseTo(2, 1);
    expect(cuts[1]).toBeCloseTo(4, 1);
    const a = await analyzeReference(CUTS, join(TMP, "ref"));
    expect(a.shots.map((s) => Math.round(s.durationSec))).toEqual([2, 2, 2]);
    expect(a.shots[0]!.motion).toBe("static");
    expect(a.shots.every((s) => s.keyframe)).toBe(true);
    expect(a.pacing.cutsPerMin).toBeCloseTo(20, 0);
  }, 60_000);

  it("tracks a moving subject from left to right", async () => {
    const tr = await trackSubject(MOVER, 0, 4, 2);
    expect(tr.length).toBeGreaterThanOrEqual(7);
    expect(tr[0]!.cx).toBeLessThan(0.35);
    expect(tr[tr.length - 1]!.cx).toBeGreaterThan(0.65);
  }, 60_000);
});
