/**
 * Render worker CLI.
 *   --demo [--tier social|draft] [--fps 30]        render the demo composition
 *   --job <job.json>                               render a job written by the web app
 * In --job mode, progress is printed as JSON lines on stdout: {"type":"progress",...}
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { makeDemoComposition, type RenderTierId } from "@kvaos/shared";
import { measureMixLoudness, renderDoc, renderStills } from "./render";
import { makeDemoMedia } from "../../../scripts/make-demo-media";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const storageDir = resolve(process.env.KVAOS_STORAGE_DIR ?? "storage");
const emit = (o: unknown) => process.stdout.write(JSON.stringify(o) + "\n");

const main = async () => {
  if (process.argv.includes("--demo")) {
    makeDemoMedia();
    const tier = (arg("--tier") ?? "social") as RenderTierId;
    const fps = Number(arg("--fps") ?? 30);
    const doc = makeDemoComposition({ fps });
    const outFile = join(storageDir, "renders", `demo_${tier}_${fps}fps.mp4`);
    let last = -1;
    const r = await renderDoc({
      doc,
      tier,
      outFile,
      storageDir,
      log: (m) => console.log(m),
      onProgress: (p) => {
        const pct = Math.floor(p.progress * 100);
        if (pct >= last + 10 || p.stage !== "rendering") {
          last = pct;
          console.log(`${p.stage} ${pct}%`);
        }
      },
    });
    console.log(JSON.stringify(r, null, 2));
    return;
  }
  const stillsFile = arg("--stills");
  if (stillsFile) {
    // { doc, timesSec, outDir, assetsDir, projectDir, scale } → PNG frames (Davin's render_still)
    const job = JSON.parse(readFileSync(stillsFile, "utf8"));
    const files = await renderStills({ ...job, storageDir, log: (m: string) => emit({ type: "log", message: m }) });
    emit({ type: "done", result: { files } });
    return;
  }
  const loudFile = arg("--loudness");
  if (loudFile) {
    // { doc, outFile, assetsDir, projectDir } → loudness of the audio mix (Studio meter)
    const job = JSON.parse(readFileSync(loudFile, "utf8"));
    const loudness = await measureMixLoudness({ ...job, storageDir, log: (m: string) => emit({ type: "log", message: m }) });
    emit({ type: "done", result: { loudness } });
    return;
  }
  const jobFile = arg("--job");
  if (!jobFile) throw new Error("Use --demo, --stills <file>, --loudness <file> or --job <file>");
  const job = JSON.parse(readFileSync(jobFile, "utf8"));
  const r = await renderDoc({
    ...job,
    storageDir,
    log: (m) => emit({ type: "log", message: m }),
    onProgress: (p) => emit({ type: "progress", ...p }),
  });
  emit({ type: "done", result: r });
};

main().catch((err) => {
  emit({ type: "error", message: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
