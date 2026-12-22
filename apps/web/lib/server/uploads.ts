import "server-only";
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { extname, join } from "node:path";
import { promisify } from "node:util";
import { extractPdf } from "@kvaos/agent";
import { probe } from "@kvaos/worker/probe";
import { db, tables, newId } from "./db";
import { projectAssetsDir } from "./paths";
import { deriveInBackground } from "./media";
import { magicMatches, sanitizeMedia } from "./sanitize";

const run = promisify(execFile);
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
export const MAX_TEXT_DOC_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_DOC_BYTES = 50 * 1024 * 1024;

const ALLOWED: Record<string, { kind: "video" | "image" | "audio" | "document"; mime: string }> = {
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
  ".txt": { kind: "document", mime: "text/plain; charset=utf-8" },
  ".md": { kind: "document", mime: "text/markdown; charset=utf-8" },
  ".markdown": { kind: "document", mime: "text/markdown; charset=utf-8" },
  ".srt": { kind: "document", mime: "text/plain; charset=utf-8" },
  ".vtt": { kind: "document", mime: "text/vtt; charset=utf-8" },
  ".csv": { kind: "document", mime: "text/csv; charset=utf-8" },
  ".json": { kind: "document", mime: "application/json; charset=utf-8" },
  ".pdf": { kind: "document", mime: "application/pdf" },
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
  if (file.size === 0) return { ok: false, error: "File is empty." };
  const maxBytes = kindInfo.kind === "document" ? (ext === ".pdf" ? MAX_PDF_DOC_BYTES : MAX_TEXT_DOC_BYTES) : MAX_UPLOAD_BYTES;
  if (file.size > maxBytes) {
    return { ok: false, error: `File is larger than ${Math.round(maxBytes / (1024 * 1024))} MB.` };
  }

  const dir = join(projectAssetsDir(projectId), "uploads");
  mkdirSync(dir, { recursive: true });
  let name = safeName(file.name);
  let n = 1;
  while (existsSync(join(dir, name))) name = safeName(`${file.name.slice(0, -ext.length)}_${n++}${ext}`);
  const full = join(dir, name);
  const bytes = Buffer.from(await file.arrayBuffer());
  const assetId = newId("ast");

  if (kindInfo.kind === "document") {
    let meta: Record<string, unknown> = { docType: ext.slice(1) };
    if (ext === ".pdf") {
      if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
        return { ok: false, error: "The file content is not a real .pdf file." };
      }
      try {
        const extracted = await extractPdf(bytes);
        const text = extracted.parts.map((p) => `[${p.location}]\n${p.text}`).join("\n\n").trim();
        if (!text) return { ok: false, error: "PDF has no readable text (scanned PDFs are not supported yet)." };
        writeFileSync(full, bytes);
        const textDir = join(projectAssetsDir(projectId), ".derived", assetId);
        mkdirSync(textDir, { recursive: true });
        writeFileSync(join(textDir, "text.txt"), text, "utf8");
        meta = {
          docType: "pdf",
          title: extracted.title || undefined,
          pages: extracted.parts.length,
          charCount: text.length,
          lineCount: text.split(/\r?\n/).length,
          textPath: `.derived/${assetId}/text.txt`,
          preview: text.slice(0, 240),
        };
      } catch {
        rmSync(full, { force: true });
        return { ok: false, error: "The PDF could not be read." };
      }
    } else {
      if (bytes.includes(0)) return { ok: false, error: `The ${ext} file contains binary bytes and was rejected.` };
      const text = bytes.toString("utf8").normalize("NFC");
      writeFileSync(full, text, "utf8");
      meta = {
        docType: ext.slice(1),
        charCount: text.length,
        lineCount: text ? text.split(/\r?\n/).length : 0,
        preview: text.slice(0, 240),
      };
    }

    const asset = {
      id: assetId,
      projectId,
      kind: "document",
      path: `uploads/${name}`,
      originalName: file.name.slice(0, 200),
      mime: kindInfo.mime,
      sizeBytes: bytes.length,
      meta,
      thumbPath: null,
      provenance: null as unknown,
      createdAt: new Date(),
    };
    await (await db()).insert(tables.assets).values(asset);
    return { ok: true, asset };
  }

  writeFileSync(full, bytes);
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
    id: assetId,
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
