/**
 * Chunked parallel render (slow: real headless Chrome + ffmpeg). Runs the worker CLI as a child process,
 * as the app does (Remotion's binaries cannot start from an over-long real path inside the test runner on Windows).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { makeDemoComposition, type CompositionDoc } from "@kvaos/shared";
import { chunkRanges } from "./chunked";
import { makeDemoMedia } from "../../../scripts/make-demo-media";

const root = process.cwd();
const storageDir = resolve(process.env.KVAOS_STORAGE_DIR ?? "storage");

/** Renders a job through `apps/worker/src/cli.ts --job` and returns its result. */
export const renderViaCli = (name: string, job: Record<string, unknown> & { doc: CompositionDoc }) => {
  const dir = join(storageDir, "test-jobs");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.json`);
  writeFileSync(file, JSON.stringify({ outFile: join(storageDir, "renders", `${name}.mp4`), ...job }));
  const r = spawnSync(process.execPath, ["--import", "tsx", join(root, "apps/worker/src/cli.ts"), "--job", file], { cwd: root, encoding: "utf8", maxBuffer: 100e6, env: { ...process.env, ESBUILD_BINARY_PATH: undefined, KVAOS_STORAGE_DIR: storageDir } });
  const lines = r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { type: string; result?: never; message?: string });
  const err = lines.find((l) => l.type === "error");
  if (err) throw new Error(err.message);
  const done = lines.find((l) => l.type === "done");
  if (!done) throw new Error(`no result: ${r.stderr.slice(-800)}`);
  return { result: done.result as unknown as Record<string, any>, logs: lines.filter((l) => l.type === "log").map((l) => l.message!) };
};

beforeAll(() => {
  makeDemoMedia();
});

describe("chunked render", () => {
  it("splits frames into inclusive ranges", () => {
    expect(chunkRanges(10, 4)).toEqual([[0, 3], [4, 7], [8, 9]]);
    expect(chunkRanges(8, 4)).toEqual([[0, 3], [4, 7]]);
  });

  it("renders in parallel chunks, re-renders only a failed chunk, and the joined file is exact", () => {
    const doc = makeDemoComposition({ fps: 30, id: "chunky" });
    doc.durationSec = 2.5; // 75 frames → chunks of 20, 20, 20, 15
    const { result: r, logs } = renderViaCli("test_chunked_hd_pro", { doc, tier: "hd_pro", chunkFrames: 20, parallel: 2, simulateFailures: ["2:1"] });
    expect(r.chunks.map((c: { attempts: number }) => c.attempts)).toEqual([1, 1, 2, 1]);
    expect(logs.filter((l) => /attempt \d failed/.test(l))).toEqual([expect.stringContaining("chunk 2 attempt 1 failed")]);
    expect(r.frames).toBe(75);
    expect(r.probe.video).toMatchObject({ codec: "h264", width: 2560, height: 1440, fps: 30 });
    expect(r.probe.audio).toMatchObject({ codec: "aac", sampleRate: 48000 });
    expect(r.avDriftSec).toBeLessThan(1 / 30);
    expect(r.probe.durationSec).toBeCloseTo(2.5, 1);
  });

  it("uhd_hfr: 3840×2160, 120 fps, H.265 Main10, exact frames, drift under one frame", () => {
    const doc = makeDemoComposition({ fps: 30, id: "hfr" });
    doc.durationSec = 1;
    const { result: r } = renderViaCli("test_uhd_hfr", { doc, tier: "uhd_hfr", parallel: 2 });
    expect(r.probe.video).toMatchObject({ codec: "hevc", width: 3840, height: 2160, fps: 120, pixFmt: "yuv420p10le", profile: "Main 10" });
    expect(r.frames).toBe(120);
    expect(r.avDriftSec).toBeLessThan(1 / 120);
  });
});