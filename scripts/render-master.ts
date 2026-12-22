/**
 * Phase 6 check: a long uhd_hfr (3840×2160 @ 120 fps, H.265 Main10) master through the real chunked pipeline.
 *   node --import tsx scripts/render-master.ts [seconds=180] [tier=uhd_hfr]
 * The demo composition is repeated to fill the length. Progress goes to storage/renders/<name>.log.
 */
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { makeDemoComposition, type CompositionDoc } from "@kvaos/shared";
import { makeDemoMedia } from "./make-demo-media";

const seconds = Number(process.argv[2] ?? 180);
const tier = process.argv[3] ?? "uhd_hfr";
const storage = resolve(process.env.KVAOS_STORAGE_DIR ?? "storage");
const name = `master_${tier}_${seconds}s`;

makeDemoMedia();
const base = makeDemoComposition({ fps: 30, id: name, title: name });
const period = base.durationSec;
const doc: CompositionDoc = structuredClone(base);
doc.durationSec = seconds;
for (const t of doc.tracks) {
  const src = base.tracks.find((x) => x.id === t.id)!.layers;
  t.layers = [];
  for (let k = 0; k * period < seconds; k++)
    for (const l of src) {
      const startSec = l.startSec + k * period;
      if (startSec >= seconds) continue;
      t.layers.push({ ...structuredClone(l), id: `${l.id}_r${k}`, startSec, durationSec: Math.min(l.durationSec, seconds - startSec) });
    }
}
for (const a of doc.audio) {
  const src = base.audio.find((x) => x.id === a.id)!.clips;
  a.clips = [];
  for (let k = 0; k * period < seconds; k++)
    for (const c of src) {
      const startSec = (c.startSec ?? 0) + k * period;
      if (startSec >= seconds) continue;
      a.clips.push({ ...structuredClone(c), id: c.id ? `${c.id}_r${k}` : undefined, startSec, ...(c.durationSec ? { durationSec: Math.min(c.durationSec, seconds - startSec) } : {}) } as typeof c);
    }
}

const dir = join(storage, "renders");
mkdirSync(dir, { recursive: true });
const jobFile = join(storage, "test-jobs", `${name}.json`);
mkdirSync(join(storage, "test-jobs"), { recursive: true });
writeFileSync(jobFile, JSON.stringify({ doc, tier, outFile: join(dir, `${name}.mp4`) }));
const log = createWriteStream(join(dir, `${name}.log`));
const started = Date.now();
log.write(`${new Date().toISOString()} start ${name}: ${seconds}s, ${tier}\n`);
const child = spawn(process.execPath, ["--import", "tsx", "apps/worker/src/cli.ts", "--job", jobFile], { env: { ...process.env, ESBUILD_BINARY_PATH: undefined, KVAOS_STORAGE_DIR: storage }, stdio: ["ignore", "pipe", "pipe"] });
let lastPct = -1;
let buf = "";
child.stdout.on("data", (d: Buffer) => {
  buf += d.toString();
  let i: number;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    try {
      const m = JSON.parse(line) as { type: string; progress?: number; stage?: string; etaSec?: number; message?: string; result?: unknown };
      if (m.type === "progress") {
        const pct = Math.floor((m.progress ?? 0) * 100);
        if (pct !== lastPct) log.write(`${new Date().toISOString()} ${m.stage} ${pct}% eta ${Math.round(m.etaSec ?? 0)}s\n`);
        lastPct = pct;
      } else log.write(`${new Date().toISOString()} ${m.type}: ${m.message ?? JSON.stringify(m.result)}\n`);
    } catch {
      log.write(`${line}\n`);
    }
  }
});
child.stderr.on("data", (d: Buffer) => log.write(`[stderr] ${d.toString().slice(0, 2000)}`));
child.on("close", (code) => {
  log.write(`${new Date().toISOString()} exit ${code} after ${Math.round((Date.now() - started) / 1000)} s\n`);
  log.end();
  process.exitCode = code ?? 1;
});
