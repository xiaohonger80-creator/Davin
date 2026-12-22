import "server-only";
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { extname, join } from "node:path";
import { promisify } from "node:util";
import { probe } from "@kvaos/worker/probe";
import { db, tables, newId } from "./db";
import { projectAssetsDir } from "./paths";
import { deriveInBackground } from "./media";
import { magicMatches, sanitizeMedia } from "./sanitize";

const run = promisify(execFile);
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

const ALLOWED: Record<string, { kind: "video" | "image" | "audio"; mime: string }> = {
  ".mp4": { kind: "video", mime: "video/mp4" },
  ".mov": { kind: "video", mime: "video/quicktime" },
  ".webm": { kind: "video", mime: "video/webm" },
  ".png": { kind: "image", mime: "image/png" },
  ".jpg": { kind: "image", mime: "image/jpeg" },
  ".jpeg": { kind: "image", mime: "image/jpeg" },
  ".webp": { kind: "image", mime: "image/webp" },
  ".mp3": { kind: "audio", mime: "audio/mpeg" },
  ".wav": { kind: "audio", mime: "audio/wav" },
  ".m4a": { kind: "audio", mime: "audio/mp4" },
};

/** Keep letters (incl. Khmer), digits, dot, dash, underscore; never trust the client name. */
const safeName = (name: string) => {
  const ext = extname(name).toLowerCase();
  const base = name.slice(0, name.length - ext.length).normalize("NFC").replace(/[^\p{L}\p{M}\p{N}_-]+/gu, "_").slice(0, 60) || "file";
  return `${base}${ext}`;
};

export type UploadResult = { ok: true; asset: typeof tables.assets.$inferSelect } | { ok: false; error: string };

export const saveUpload = async (projectId: string, file: File): Promise<UploadResult> => {
  const ext = extname(file.name).toLowerCase();
  const kindInfo = ALLOWED[ext];
  if (!kindInfo) return { ok: false, error: `File type ${ext || "(none)"} is not allowed.` };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: "File is larger than 500 MB." };
  if (file.size === 0) return { ok: false, error: "File is empty." };

  const dir = join(projectAssetsDir(projectId), "uploads");
  mkdirSync(dir, { recursive: true });
  let name = safeName(file.name);
  let n = 1;
  while (existsSync(join(dir, name))) name = safeName(`${file.name.slice(0, -ext.length)}_${n++}${ext}`);
  const full = join(dir, name);
  writeFileSync(full, Buffer.from(await file.arrayBuffer()));
  const { rmSync } = await import("node:fs");
  if (!magicMatches(full, ext)) {
    rmSync(full, { force: true });
    return { ok: false, error: `The file content is not a real ${ext} file.` };
  }
  let sizeBytes = file.size;
  try {
    sizeBytes = (await sanitizeMedia(full, ext, kindInfo.kind)).bytes;
  } catch {
    rmSync(full, { force: true });
    return { ok: false, error: "The file could not be read as media." };
  }

  // ffprobe doubles as a content check: a file that does not decode is rejected.
  let meta: Record<string, unknown> = {};
  try {
    const p = probe(full);
    if (kindInfo.kind !== "image" && !p.video && !p.audio) throw new Error("no streams");
    meta = { durationSec: p.durationSec, video: p.video, audio: p.audio, sanitized: true };
  } catch {
    rmSync(full, { force: true });
    return { ok: false, error: "The file could not be read as media." };
  }

  let thumbPath: string | null = null;
  if (kindInfo.kind !== "audio") {
    const thumbs = join(projectAssetsDir(projectId), ".thumbs");
    mkdirSync(thumbs, { recursive: true });
    const thumb = join(thumbs, `${name}.jpg`);
    const seek = kindInfo.kind === "video" ? ["-ss", String(Math.min(1, Number(meta.durationSec ?? 0) / 2))] : [];
    try {
      await run("ffmpeg", ["-y", "-v", "error", ...seek, "-i", full, "-frames:v", "1", "-vf", "scale=320:-2", thumb]);
      thumbPath = `.thumbs/${name}.jpg`;
    } catch {
      thumbPath = null;
    }
  }

  const asset = {
    id: newId("ast"),
    projectId,
    kind: kindInfo.kind,
    path: `uploads/${name}`,
    originalName: file.name.slice(0, 200),
    mime: kindInfo.mime,
    sizeBytes,
    meta,
    thumbPath,
    provenance: null as unknown,
    createdAt: new Date(),
  };
  await (await db()).insert(tables.assets).values(asset);
  deriveInBackground(projectId, asset); // proxy, waveform peaks and filmstrip for the Studio timeline
  return { ok: true, asset };
};
