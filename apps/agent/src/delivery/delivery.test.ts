import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const TMP = mkdtempSync(join(tmpdir(), "kvaos-dlv-"));
process.env.KVAOS_STORAGE_DIR = TMP;
const { getDb, tables, newId } = await import("@kvaos/db");
const { makeDemoComposition } = await import("@kvaos/shared");
const { assetsDir, saveComposition } = await import("../project");
const { fitRenderModel, renderPlan } = await import("./estimate");
const { prepareMedia, probeSource, chooseFpsMode } = await import("./prepare");

const ff = (...a: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);
let n = 0;
const newProject = async () => {
  const db = await getDb();
  const ws = `ws_d${++n}`, pid = `prj_d${n}`;
  await db.insert(tables.workspaces).values({ id: ws, name: "t" });
  await db.insert(tables.projects).values({ id: pid, workspaceId: ws, title: "t" });
  await saveComposition(pid, makeDemoComposition({ id: pid, title: "t" }), "test");
  return { ws, pid };
};
const addAsset = async (pid: string, rel: string, kind: "video" | "image" | "audio", make: (f: string) => void) => {
  const f = join(assetsDir(pid), rel);
  mkdirSync(join(f, ".."), { recursive: true });
  make(f);
  await (await getDb()).insert(tables.assets).values({ id: newId("ast"), projectId: pid, kind, path: rel, originalName: rel, mime: "x", sizeBytes: statSync(f).size, meta: {} });
  return `asset:${rel}`;
};

beforeAll(async () => {
  await getDb("memory://");
});

describe("render estimate", () => {
  it("fits overhead + rate from past renders and lands within ±30 % after 5 calibration renders", async () => {
    // A machine that needs 12 s to start plus 0.05 s per megapixel-frame, with ±10 % noise.
    const truth = (frames: number, mp: number) => 12 + 0.05 * frames * mp;
    const noise = [1.08, 0.93, 1.05, 0.97, 1.1];
    const samples = [
      [300, 8.29], [600, 8.29], [120, 8.29], [900, 3.69], [450, 8.29],
    ].map(([f, mp], i) => ({ frames: f!, megapixels: mp!, seconds: truth(f!, mp!) * noise[i]! }));
    const fit = fitRenderModel(samples, 0.2);
    expect(fit.rate).toBeGreaterThan(0.04);
    expect(fit.rate).toBeLessThan(0.06);
    const doc = { width: 1920, height: 1080, fps: 30, durationSec: 180 };
    const plan = await renderPlan(doc, "uhd_hfr", { samples });
    const actual = truth(180 * 120, 8.2944);
    expect(plan.frames).toBe(21600);
    expect([plan.width, plan.height, plan.fps]).toEqual([3840, 2160, 120]);
    expect(plan.codec).toBe("H.265 Main10 (MP4)");
    expect(Math.abs(plan.estimatedSeconds - actual) / actual).toBeLessThan(0.3);
    expect(plan.basis.calibrated).toBe(true);
    // ProRes master is much bigger than the H.265 delivery file.
    const pr = await renderPlan(doc, "uhd_hfr", { samples, prores: true });
    expect(pr.storageBytes).toBeGreaterThan(plan.storageBytes * 10);
    expect(pr.storageBytes / 1e9).toBeGreaterThan(50); // ~3.5 Gbit/s for 3 minutes
  });

  it("without history it uses the machine defaults and says it is not calibrated", async () => {
    const p = await renderPlan({ width: 1080, height: 1920, fps: 30, durationSec: 30 }, "social", { samples: [] });
    expect([p.width, p.height]).toEqual([1080, 1920]);
    expect(p.basis.calibrated).toBe(false);
    expect(p.rangeSeconds[0]).toBeLessThan(p.estimatedSeconds);
    expect(p.notes.join(" ")).toMatch(/after 5/);
  });
});

describe("prepare_media", () => {
  it("upscales, interpolates to 120 fps or holds frames per clip, converts audio, and caches", async () => {
    const { pid } = await newProject();
    const short = await addAsset(pid, "uploads/ai_shot.mp4", "video", (f) => ff("-f", "lavfi", "-i", "testsrc2=s=320x180:r=24:d=1", "-pix_fmt", "yuv420p", f));
    const shot30 = await addAsset(pid, "uploads/shot30.mp4", "video", (f) => ff("-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=1", "-f", "lavfi", "-i", "sine=f=440:d=1:sample_rate=44100", "-shortest", "-pix_fmt", "yuv420p", f));
    const music = await addAsset(pid, "uploads/music.mp3", "audio", (f) => ff("-f", "lavfi", "-i", "sine=f=220:d=1:sample_rate=44100", f));
    const doc = makeDemoComposition({ id: pid, title: "t" });
    doc.tracks = [{ id: "v", name: "v", layers: [
      { id: "a", name: "a", type: "video", startSec: 0, durationSec: 1, src: short },
      { id: "b", name: "b", type: "video", startSec: 1, durationSec: 1, src: shot30 },
    ] }] as never;
    doc.audio = [{ id: "m", kind: "music", clips: [{ src: music, startSec: 0, durationSec: 1 }] }];
    const target = { width: 1280, height: 720, fps: 120 };
    const r = await prepareMedia(pid, doc, target, { fpsModes: { [short]: "hold" } });
    const byIn = Object.fromEntries(r.items.map((x) => [x.src, x]));
    expect(byIn[short]!.fpsMode).toBe("hold");
    expect(byIn[short]!.ops).toEqual(["upscale 320×180→1280×720"]);
    expect(byIn[shot30]!.fpsMode).toBe("interpolate");
    expect(byIn[shot30]!.ops).toEqual(["upscale 320×180→1280×720", "interpolate 30→120 fps", "audio 48 kHz / 24-bit"]);
    expect(byIn[music]!.ops).toEqual(["audio 48 kHz / 24-bit"]);
    const out = await probeSource(join(assetsDir(pid), byIn[shot30]!.out.slice(6)));
    expect([out.width, out.height, Math.round(out.fps!)]).toEqual([1280, 720, 120]);
    expect([out.sampleRate, out.bits]).toEqual([48000, 24]);
    expect(r.doc.tracks[0]!.layers.map((l) => l.src)).toEqual([byIn[short]!.out, byIn[shot30]!.out]);
    expect(r.doc.audio[0]!.clips[0]!.src).toBe(byIn[music]!.out);
    // Second run: everything comes from the cache, nothing is re-encoded.
    const again = await prepareMedia(pid, doc, target, { fpsModes: { [short]: "hold" } });
    expect(again.items.every((x) => x.cached)).toBe(true);
    // Already-prepared sources are left alone.
    expect((await prepareMedia(pid, r.doc, target)).items).toEqual([]);
  }, 120_000);

  it("chooses hold for 24 fps and long footage, interpolate for short 30 fps shots", () => {
    expect(chooseFpsMode(24, 120, 4)).toBe("hold");
    expect(chooseFpsMode(30, 120, 4)).toBe("interpolate");
    expect(chooseFpsMode(30, 120, 60)).toBe("hold");
    expect(chooseFpsMode(120, 120, 4)).toBe("hold");
  });
});
