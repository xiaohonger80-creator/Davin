/**
 * Phase 6 checks on real renders of the same composition:
 *  1. Timing is identical at 30 and 120 fps: frame k of a 30 fps render matches frame 4k of the 120 fps master
 *     (SSIM) better than the neighbouring 120 fps frames do, at 5 timestamps.
 *  2. The preview equals the 4K final: draft (540p) vs the 4K master scaled down, at 10 timestamps (SSIM ≥ 0.95).
 *   node --import tsx scripts/check-parity.ts <job.json of the 120 fps master> <master.mp4>
 *   node --import tsx scripts/check-parity.ts marker      (renders a moving-bar timing marker at 4K/120 first)
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { makeDemoComposition } from "@kvaos/shared";

const storage = resolve(process.env.KVAOS_STORAGE_DIR ?? "storage");
const markerMode = process.argv[2] === "marker";
/** A white bar crossing a black frame in 2 s: neighbouring frames differ by ~31 px at 30 fps, so timing errors show. */
const markerDoc = () => {
  const doc = makeDemoComposition({ fps: 30, id: "marker", title: "marker" });
  doc.durationSec = 2;
  doc.audio = [];
  doc.tracks = [
    { id: "bg", name: "bg", layers: [{ id: "black", name: "black", type: "shape", startSec: 0, durationSec: 2, box: { x: 0, y: 0, width: 1920, height: 1080 }, props: { fill: "#000" } }] },
    { id: "bar", name: "bar", layers: [{ id: "bar", name: "bar", type: "shape", startSec: 0, durationSec: 2, box: { x: 0, y: 0, width: 40, height: 1080 }, keyframes: { x: [{ t: 0, v: 0 }, { t: 2, v: 1880 }] }, props: { fill: "#fff" } }] },
  ] as typeof doc.tracks;
  return doc;
};
const job = markerMode ? { doc: markerDoc() } : (JSON.parse(readFileSync(process.argv[2]!, "utf8")) as { doc: { durationSec: number } });

const render = (tier: string) => {
  const name = `parity${markerMode ? "_marker" : ""}_${tier}`;
  const out = join(storage, "renders", `${name}.mp4`);
  const file = join(storage, "test-jobs", `${name}.json`);
  writeFileSync(file, JSON.stringify({ doc: job.doc, tier, outFile: out }));
  const r = spawnSync(process.execPath, ["--import", "tsx", "apps/worker/src/cli.ts", "--job", file], { encoding: "utf8", maxBuffer: 100e6, env: { ...process.env, ESBUILD_BINARY_PATH: undefined } });
  if (!r.stdout.includes('"type":"done"')) throw new Error(`${tier} render failed: ${r.stdout.slice(-600)} ${r.stderr.slice(-600)}`);
  return out;
};

/** SSIM (All) of frame a of fileA vs frame b of fileB, both scaled to w×h. */
const ssim = (fileA: string, a: number, fileB: string, b: number, w: number, h: number) => {
  const out = execFileSync("ffmpeg", [
    "-v", "error", "-i", fileA, "-i", fileB, "-filter_complex",
    `[0:v]select=eq(n\\,${a}),scale=${w}:${h}:flags=lanczos,format=yuv420p,setpts=PTS-STARTPTS[x];[1:v]select=eq(n\\,${b}),scale=${w}:${h}:flags=lanczos,format=yuv420p,setpts=PTS-STARTPTS[y];[x][y]ssim=stats_file=-`,
    "-frames:v", "1", "-f", "null", "-",
  ], { encoding: "utf8" });
  return Number(/All:([\d.]+)/.exec(out)?.[1] ?? NaN);
};

const reuse = join(storage, "renders", "parity_marker_uhd_hfr.mp4");
const master = markerMode ? (process.env.PARITY_REUSE_MASTER && existsSync(reuse) ? reuse : render("uhd_hfr")) : process.argv[3]!;
const frames30 = Math.floor(job.doc.durationSec * 30);
const pick = (n: number) => Array.from({ length: n }, (_, i) => Math.min(frames30 - 1, Math.round(((i + 0.5) * frames30) / n)));
let ok = true;

console.log("1) timing at 30 vs 120 fps (social 1080p vs 4K/120, compared at 960×540)");
const social = render("social");
for (const k of pick(5)) {
  const same = ssim(social, k, master, 4 * k, 960, 540);
  const before = k > 0 ? ssim(social, k, master, 4 * k - 4, 960, 540) : 0;
  const after = ssim(social, k, master, Math.min(4 * k + 4, 4 * frames30 - 1), 960, 540);
  const pass = same >= 0.95 && same >= before && same >= after;
  ok &&= pass;
  console.log(`${pass ? "✅" : "❌"} t=${(k / 30).toFixed(3)} s: SSIM same frame ${same.toFixed(4)} · 1/30 s earlier ${before.toFixed(4)} · later ${after.toFixed(4)}`);
}

console.log("2) preview = 4K final (draft 540p vs 4K/120 scaled to 960×540)");
const draft = render("draft");
for (const k of pick(10)) {
  const v = ssim(draft, k, master, 4 * k, 960, 540);
  const pass = v >= 0.95;
  ok &&= pass;
  console.log(`${pass ? "✅" : "❌"} t=${(k / 30).toFixed(3)} s: SSIM ${v.toFixed(4)}`);
}
process.exitCode = ok ? 0 : 1;
