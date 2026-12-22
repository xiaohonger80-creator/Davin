import "server-only";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { denoise, detectSilences, makeFilmstrip, makePeaks, makeProxy, type Filmstrip, type Range } from "@kvaos/worker/media";
import type { CompositionDoc } from "@kvaos/shared";
import { and, db, eq, newId, tables } from "./db";
import { projectAssetsDir, projectDir, projectJobsDir, REPO_ROOT, STORAGE_DIR, WORKER_CLI } from "./paths";

export type AssetMeta = {
  durationSec?: number;
  video?: { width: number; height: number; fps: number };
  audio?: unknown;
  proxy?: string;
  filmstrip?: Filmstrip;
  peaks?: string;
  silences?: Record<string, Range[]>;
  transcript?: unknown;
  [k: string]: unknown;
};
type AssetRow = typeof tables.assets.$inferSelect;

export const getAsset = async (projectId: string, assetId: string) => {
  const [a] = await (await db()).select().from(tables.assets).where(and(eq(tables.assets.projectId, projectId), eq(tables.assets.id, assetId)));
  return a ?? null;
};

const setMeta = async (a: AssetRow, patch: Partial<AssetMeta>) => {
  const meta = { ...(a.meta as AssetMeta), ...patch };
  await (await db()).update(tables.assets).set({ meta }).where(eq(tables.assets.id, a.id));
  a.meta = meta;
  return meta;
};

const derivedDir = (projectId: string, assetId: string) => join(projectAssetsDir(projectId), ".derived", assetId);
const rel = (assetId: string, file: string) => `.derived/${assetId}/${file}`;
const full = (projectId: string, a: AssetRow) => join(projectAssetsDir(projectId), a.path);

/** In-flight jobs, so two requests for the same derivative do not run ffmpeg twice. */
const g = globalThis as unknown as { __kvaosDerive?: Map<string, Promise<unknown>> };
const inflight = (g.__kvaosDerive ??= new Map());
const once = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
  const cur = inflight.get(key) as Promise<T> | undefined;
  if (cur) return cur;
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
};

export type DeriveKind = "proxy" | "filmstrip" | "peaks";

/** Make (once) and return a derivative: a 720p proxy, filmstrip thumbnails or waveform peaks. */
export const derive = async (projectId: string, a: AssetRow, what: DeriveKind): Promise<AssetMeta> => {
  const meta = a.meta as AssetMeta;
  const src = full(projectId, a);
  const dir = derivedDir(projectId, a.id);
  return once(`${a.id}:${what}`, async () => {
    if (what === "proxy") {
      if (a.kind !== "video") throw new Error("Proxies are for video");
      if (meta.proxy && existsSync(join(projectAssetsDir(projectId), meta.proxy))) return meta;
      // Small videos (≤ 720p) do not need a proxy.
      if ((meta.video?.width ?? 0) <= 1280 && (meta.video?.height ?? 0) <= 1280) return setMeta(a, { proxy: a.path });
      await makeProxy(src, join(dir, "proxy.mp4"));
      return setMeta(a, { proxy: rel(a.id, "proxy.mp4") });
    }
    if (what === "filmstrip") {
      if (a.kind !== "video") throw new Error("Filmstrips are for video");
      if (meta.filmstrip && existsSync(join(projectAssetsDir(projectId), meta.filmstrip.path))) return meta;
      const fs = await makeFilmstrip(src, join(dir, "filmstrip.jpg"), meta.durationSec ?? 1, rel(a.id, "filmstrip.jpg"));
      return setMeta(a, { filmstrip: fs });
    }
    if (a.kind === "image" || a.kind === "document") throw new Error("No audio peaks for this file");
    if (meta.peaks && existsSync(join(projectAssetsDir(projectId), meta.peaks))) return meta;
    await makePeaks(src, join(dir, "peaks.json"));
    return setMeta(a, { peaks: rel(a.id, "peaks.json") });
  });
};

/** Start the derivatives for a new upload in the background (proxy first: it makes scrubbing smooth). */
export const deriveInBackground = (projectId: string, a: AssetRow) => {
  const kinds: DeriveKind[] = a.kind === "video" ? ["proxy", "peaks", "filmstrip"] : a.kind === "audio" ? ["peaks"] : [];
  void (async () => {
    for (const k of kinds) await derive(projectId, a, k).catch(() => undefined);
  })();
};

export const silences = async (projectId: string, a: AssetRow, minSec: number): Promise<Range[]> => {
  const key = minSec.toFixed(2);
  const cached = (a.meta as AssetMeta).silences?.[key];
  if (cached) return cached;
  const list = await once(`${a.id}:sil:${key}`, () => detectSilences(full(projectId, a), minSec));
  await setMeta(a, { silences: { ...((a.meta as AssetMeta).silences ?? {}), [key]: list } });
  return list;
};

/** Noise-reduced copy as a new asset (the original is kept). */
export const denoiseAsset = async (projectId: string, a: AssetRow, strength: "light" | "medium" | "strong") => {
  if (a.kind === "image") throw new Error("Images have no audio");
  const isVideo = a.kind === "video";
  const stem = basename(a.path, extname(a.path));
  const name = `${stem}.clean-${strength}${isVideo ? ".mp4" : ".wav"}`;
  const out = join(projectAssetsDir(projectId), "processed", name);
  await once(`${a.id}:dn:${strength}`, () => denoise(full(projectId, a), out, isVideo, strength));
  const row = {
    id: newId("ast"),
    projectId,
    kind: a.kind,
    path: `processed/${name}`,
    originalName: `${a.originalName} (clean ${strength})`.slice(0, 200),
    mime: isVideo ? "video/mp4" : "audio/wav",
    sizeBytes: statSync(out).size,
    meta: { ...(a.meta as AssetMeta), proxy: undefined, peaks: undefined, filmstrip: undefined, silences: undefined, denoisedFrom: a.id },
    thumbPath: a.thumbPath,
    provenance: null as unknown,
    createdAt: new Date(),
  };
  await (await db()).insert(tables.assets).values(row);
  deriveInBackground(projectId, row);
  return row;
};

/** Loudness of the audio mix of a composition (renders audio only in a worker process). */
export const measureMixLoudness = async (projectId: string, doc: CompositionDoc) => {
  const id = newId("ldn");
  mkdirSync(projectJobsDir(projectId), { recursive: true });
  const jobFile = join(projectJobsDir(projectId), `${id}.json`);
  const outFile = join(projectDir(projectId), "tmp", `${id}.wav`);
  writeFileSync(jobFile, JSON.stringify({ doc, outFile, assetsDir: projectAssetsDir(projectId), projectDir: projectDir(projectId) }));
  return new Promise<{ integratedLufs: number; truePeakDb: number; lra: number; durationSec: number }>((ok, fail) =>
    execFile(process.execPath, ["--import", "tsx", WORKER_CLI, "--loudness", jobFile], { cwd: REPO_ROOT, env: { ...process.env, KVAOS_STORAGE_DIR: STORAGE_DIR }, maxBuffer: 20e6, timeout: 600_000 }, async (err, out) => {
      const lines = String(out).trim().split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const done = lines.find((l) => l.type === "done");
      const { rmSync } = await import("node:fs");
      rmSync(outFile, { force: true });
      if (done) return ok(done.result.loudness);
      fail(new Error(lines.find((l) => l.type === "error")?.message ?? err?.message ?? "loudness measurement failed"));
    }),
  );
};

/** "asset:<path>" → source length in seconds, for fillAudioDurations. */
export const assetLengths = async (projectId: string) => {
  const rows = await (await db()).select({ path: tables.assets.path, meta: tables.assets.meta }).from(tables.assets).where(eq(tables.assets.projectId, projectId));
  const m = new Map(rows.map((r) => [`asset:${r.path}`, Number((r.meta as AssetMeta)?.durationSec) || undefined]));
  return (src: string) => m.get(src);
};