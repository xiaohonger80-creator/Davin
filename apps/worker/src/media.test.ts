import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { denoise, detectSilences, makeFilmstrip, makePeaks, makeProxy } from "./media";
import { probe } from "./probe";

const dir = mkdtempSync(join(tmpdir(), "kvaos-media-"));
const ff = (...a: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);

describe("media derivatives", () => {
  it("finds silences, draws peaks, denoises audio", async () => {
    // 1 s tone, 1.5 s silence, 1 s tone, 0.3 s silence (too short), 1 s tone
    const wav = join(dir, "speech.wav");
    ff(
      "-f", "lavfi", "-i", "sine=f=440:d=1", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=1.5",
      "-f", "lavfi", "-i", "sine=f=440:d=1", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=0.3",
      "-f", "lavfi", "-i", "sine=f=440:d=1",
      "-filter_complex", "[0][1][2][3][4]concat=n=5:v=0:a=1,aresample=48000", wav,
    );
    const sil = await detectSilences(wav, 0.7);
    expect(sil).toHaveLength(1);
    expect(sil[0]!.startSec).toBeCloseTo(1, 1);
    expect(sil[0]!.endSec).toBeCloseTo(2.5, 1);

    const p = await makePeaks(wav, join(dir, "peaks.json"));
    expect(p.count).toBeGreaterThanOrEqual(239);
    const data = Buffer.from(JSON.parse(readFileSync(p.path, "utf8")).data, "base64");
    expect(data[25]).toBeGreaterThan(80); // tone (ffmpeg's sine is at 1/8 amplitude → sqrt scale ≈ 90)
    expect(data[75]).toBeLessThan(5); // silence

    const clean = join(dir, "clean.wav");
    await denoise(wav, clean, false, "light");
    expect(probe(clean).durationSec).toBeCloseTo(4.8, 1);
  }, 60000);

  it("makes a 720p proxy and a filmstrip from 1080p video", async () => {
    const mp4 = join(dir, "v1080.mp4");
    ff("-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=30:d=4", "-f", "lavfi", "-i", "sine=d=4", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", mp4);
    const proxy = join(dir, "proxy.mp4");
    await makeProxy(mp4, proxy);
    const pr = probe(proxy);
    expect(pr.video).toMatchObject({ width: 1280, height: 720 });
    expect(pr.audio).toBeTruthy();
    const fs = await makeFilmstrip(mp4, join(dir, "fs.jpg"), 4, "fs.jpg");
    expect(fs).toMatchObject({ count: 2, cols: 2, w: 160, h: 90 });
    expect(existsSync(join(dir, "fs.jpg"))).toBe(true);
    expect(existsSync(join(dir, "fs.part.jpg"))).toBe(false);
  }, 120000);
});
