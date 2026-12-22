import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createNetServer } from "node:net";
import { bundle } from "@remotion/bundler";
import { renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import {
  RENDER_TIERS,
  tierFps,
  tierScale,
  validateComposition,
  type CompositionDoc,
  type RenderTierId,
} from "@kvaos/shared";
import { startStaticServer } from "./static-server";
import { probe, type ProbeResult } from "./probe";
import { measureLoudness, normalizeLoudness, type Loudness } from "./loudness";
import { compileProjectLayers } from "./compile";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const engineDir = join(repoRoot, "packages/engine/src");
const sharedDir = join(repoRoot, "packages/shared/src");

const hashDir = (dirs: string[]): string => {
  const h = createHash("sha256");
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (!name.endsWith(".test.ts")) h.update(name).update(readFileSync(p));
    }
  };
  dirs.forEach(walk);
  return h.digest("hex").slice(0, 16);
};

/** Bundle the engine once per code version and reuse it (cache keyed by source hash). */
export const getBundle = async (storageDir: string, log: (m: string) => void = () => {}): Promise<string> => {
  const key = hashDir([engineDir, sharedDir]);
  const outDir = join(storageDir, ".bundle-cache", key);
  if (existsSync(join(outDir, "index.html"))) return outDir;
  log(`Bundling engine (${key})…`);
  mkdirSync(outDir, { recursive: true });
  return bundle({
    entryPoint: join(engineDir, "entry.ts"),
    outDir,
    onProgress: (p) => p % 25 === 0 && log(`bundle ${p}%`),
  });
};

export type RenderJob = {
  doc: CompositionDoc;
  tier: RenderTierId;
  outFile: string;
  storageDir: string;
  /** Folder that holds the project's assets/ (served as "asset:" root). Defaults to storage/assets. */
  assetsDir?: string;
  /** Folder that holds "layers/*.tsx" code layers. */
  projectDir?: string;
  /** Chunked render options (hd_pro / uhd / uhd_hfr always chunk). */
  chunked?: boolean;
  chunkFrames?: number;
  parallel?: number;
  prores?: boolean;
  workDir?: string;
  simulateFailures?: string[];
  onProgress?: (p: { stage: string; progress: number; renderedFrames?: number; totalFrames?: number; etaSec?: number }) => void;
  log?: (m: string) => void;
};

export type RenderResult = {
  outFile: string;
  probe: ProbeResult;
  /** Chunked tiers: frame count check, A/V drift and per-chunk attempts. */
  frames?: number;
  avDriftSec?: number | null;
  chunks?: { index: number; from: number; to: number; attempts: number; seconds: number; reused: boolean }[];
  /** Audio loudness before/after normalising to the tier target (absent when the video has no audio). */
  loudness?: { targetLufs: number; before: Loudness; after: Loudness };
  seconds: number;
};

export const prepareRender = async (job: Pick<RenderJob, "doc" | "projectDir" | "storageDir" | "assetsDir" | "log">) => {
  const v = validateComposition(job.doc);
  if (!v.ok) throw new Error(`Invalid composition:\n${v.errors.join("\n")}`);
  const components = v.doc.tracks.flatMap((t) => t.layers.map((l) => l.component ?? "")).filter(Boolean);
  const { compiled, errors } = await compileProjectLayers(components, async (p) =>
    readFileSync(join(job.projectDir ?? ".", p), "utf8"),
  );
  const failed = Object.entries(errors);
  if (failed.length) {
    throw new Error(
      "Code layers failed code_check:\n" +
        failed.map(([f, iss]) => iss.map((i) => `${f}:${i.line}:${i.column} ${i.message}`).join("\n")).join("\n"),
    );
  }
  const serveUrl = await getBundle(job.storageDir, job.log);
  const server = await startStaticServer(job.assetsDir ?? join(job.storageDir, "assets"));
  // Remotion serves the bundle on its own port and starts at 3000 by default, which
  // collides with the web app. Always hand it a free port.
  const port = await freePort();
  return { doc: v.doc, compiled, serveUrl, server, port };
};

export const freePort = (): Promise<number> =>
  new Promise((ok, fail) => {
    const s = createNetServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      const p = typeof a === "object" && a ? a.port : 0;
      s.close(() => ok(p));
    });
  });

export const renderDoc = async (job: RenderJob): Promise<RenderResult> => {
  const started = Date.now();
  const tier = RENDER_TIERS[job.tier];
  if (!tier.available) throw new Error(`Render tier "${job.tier}" is not available.`);
  if (tier.chunked || job.chunked) {
    const { renderChunked } = await import("./chunked");
    return renderChunked(job);
  }
  job.onProgress?.({ stage: "preparing", progress: 0 });
  const { doc, compiled, serveUrl, server, port } = await prepareRender(job);
  try {
    const fps = tierFps(tier, doc.fps);
    const renderDocAtFps: CompositionDoc = { ...doc, fps };
    const inputProps = { doc: renderDocAtFps, assetBaseUrl: server.url, compiledLayers: compiled };
    const composition = await selectComposition({ serveUrl, id: "Main", inputProps, port });
    mkdirSync(dirname(job.outFile), { recursive: true });
    await renderMedia({
      composition,
      serveUrl,
      codec: tier.codec === "h265" ? "h265" : tier.codec === "prores" ? "prores" : "h264",
      outputLocation: job.outFile,
      inputProps,
      crf: tier.crf,
      audioBitrate: tier.audioBitrate as `${number}k`,
      audioCodec: "aac",
      scale: tierScale(tier, doc.width, doc.height),
      pixelFormat: "yuv420p",
      // BT.709 limited range like the chunked 4K path; Remotion's default is full-range BT.601 ("yuvj420p"),
      // which players show with different contrast than the 4K master.
      colorSpace: "bt709",
      chromiumOptions: { gl: "angle" },
      port,
      onProgress: ({ progress, renderedFrames }) =>
        job.onProgress?.({ stage: "rendering", progress, renderedFrames, totalFrames: composition.durationInFrames }),
    });
    job.onProgress?.({ stage: "verifying", progress: 1 });
    let loudness: RenderResult["loudness"];
    if (probe(job.outFile).audio) {
      const target = doc.loudnessLufs ?? tier.loudnessLufs;
      const { before, after } = await normalizeLoudness(job.outFile, target, tier.audioBitrate);
      loudness = { targetLufs: target, before, after };
    }
    const info = probe(job.outFile);
    return { outFile: job.outFile, probe: info, loudness, seconds: (Date.now() - started) / 1000 };
  } finally {
    await server.close();
  }
};

/** Mix only the audio (WAV, no picture) and measure its loudness: the Studio loudness meter. */
export const measureMixLoudness = async (job: Omit<RenderJob, "tier" | "outFile" | "onProgress"> & { outFile: string }): Promise<Loudness & { durationSec: number }> => {
  const { doc, compiled, serveUrl, server, port } = await prepareRender(job);
  try {
    const inputProps = { doc, assetBaseUrl: server.url, compiledLayers: compiled };
    const composition = await selectComposition({ serveUrl, id: "Main", inputProps, port });
    mkdirSync(dirname(job.outFile), { recursive: true });
    await renderMedia({ composition, serveUrl, codec: "wav", outputLocation: job.outFile, inputProps, chromiumOptions: { gl: "angle" }, port });
    return { ...(await measureLoudness(job.outFile)), durationSec: probe(job.outFile).durationSec };
  } finally {
    await server.close();
  }
};

/** Render single frames (PNG) at given times in seconds — used by code_check and golden tests. */
export const renderStills = async (
  job: Omit<RenderJob, "tier" | "outFile" | "onProgress"> & { timesSec: number[]; outDir: string; scale?: number },
): Promise<string[]> => {
  const { doc, compiled, serveUrl, server, port } = await prepareRender(job);
  try {
    const inputProps = { doc, assetBaseUrl: server.url, compiledLayers: compiled };
    const composition = await selectComposition({ serveUrl, id: "Main", inputProps, port });
    mkdirSync(job.outDir, { recursive: true });
    const files: string[] = [];
    for (const t of job.timesSec) {
      const frame = Math.min(composition.durationInFrames - 1, Math.round(t * doc.fps));
      const output = join(job.outDir, `${doc.id}_${doc.fps}fps_${t.toFixed(2)}s.png`);
      await renderStill({ composition, serveUrl, output, frame, inputProps, scale: job.scale ?? 0.5, chromiumOptions: { gl: "angle" }, port });
      files.push(output);
    }
    return files;
  } finally {
    await server.close();
  }
};
