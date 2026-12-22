/**
 * Phase 6 check: the render estimate is within ±30 % after 5 calibration renders.
 *   node --import tsx scripts/check-estimate.ts [tier=hd_pro]
 * Renders the demo at 5 lengths (calibration), fits the model exactly as render_plan does, predicts a 6th, longer
 * render, renders it, and compares. Run it on an otherwise idle machine.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { makeDemoComposition, type RenderTierId } from "@kvaos/shared";
import { renderPlan, type RenderSample } from "../apps/agent/src/delivery/estimate";
import { makeDemoMedia } from "./make-demo-media";

const tier = (process.argv[2] ?? "hd_pro") as RenderTierId;
const storage = resolve(process.env.KVAOS_STORAGE_DIR ?? "storage");
mkdirSync(join(storage, "test-jobs"), { recursive: true });
makeDemoMedia();

const render = (sec: number, i: number) => {
  const doc = makeDemoComposition({ fps: 30, id: `cal${i}`, title: "cal" });
  doc.durationSec = sec;
  const file = join(storage, "test-jobs", `estimate_${tier}_${i}.json`);
  writeFileSync(file, JSON.stringify({ doc, tier, outFile: join(storage, "renders", `estimate_${tier}_${i}.mp4`) }));
  const r = spawnSync(process.execPath, ["--import", "tsx", "apps/worker/src/cli.ts", "--job", file], { encoding: "utf8", maxBuffer: 100e6, env: { ...process.env, ESBUILD_BINARY_PATH: undefined } });
  const done = r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { type: string; result?: { seconds: number; frames?: number; probe: { durationSec: number; video: { width: number; height: number; fps: number } } } }).find((l) => l.type === "done");
  if (!done?.result) throw new Error(`render failed: ${r.stdout.slice(-500)} ${r.stderr.slice(-500)}`);
  const v = done.result.probe.video;
  return { doc, sample: { frames: done.result.frames ?? Math.round(done.result.probe.durationSec * v.fps), megapixels: (v.width * v.height) / 1e6, seconds: done.result.seconds } satisfies RenderSample };
};

const samples: RenderSample[] = [];
for (const [i, sec] of [2, 4, 6, 3, 5].entries()) {
  const { sample } = render(sec, i);
  samples.push(sample);
  console.log(`calibration ${i + 1}: ${sec} s → ${sample.frames} frames in ${sample.seconds.toFixed(1)} s`);
}
const target = makeDemoComposition({ fps: 30, id: "cal_target", title: "cal" });
target.durationSec = 10;
const plan = await renderPlan(target, tier, { samples });
const actual = render(10, 5).sample.seconds;
const err = (plan.estimatedSeconds - actual) / actual;
console.log(`${Math.abs(err) <= 0.3 ? "✅" : "❌"} ${tier} 10 s: estimated ${plan.estimatedSeconds} s (range ${plan.rangeSeconds.join("–")} s), actual ${actual.toFixed(1)} s → error ${(err * 100).toFixed(1)} %`);
console.log(`model: ${plan.basis.secondsPerMegapixelFrame} s per megapixel-frame + ${plan.basis.overheadSec} s overhead (${plan.basis.samples} samples)`);
process.exitCode = Math.abs(err) <= 0.3 ? 0 : 1;
