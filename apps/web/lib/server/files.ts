import "server-only";
import { createReadStream, statSync } from "node:fs";
import { basename, extname } from "node:path";
import { Readable } from "node:stream";

const TYPES: Record<string, string> = {
  ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
  ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".ogg": "audio/ogg",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".markdown": "text/plain; charset=utf-8",
  ".srt": "text/plain; charset=utf-8", ".vtt": "text/plain; charset=utf-8", ".csv": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".pdf": "application/pdf",
};
const FORCE_ATTACHMENT = new Set([".txt", ".md", ".markdown", ".srt", ".vtt", ".csv", ".json", ".pdf"]);

/**
 * RFC 6266 / 5987 attachment header. HTTP headers are Latin-1, so a Khmer file name must go in `filename*`
 * (UTF-8, percent-encoded) with an ASCII `filename` fallback; a raw Khmer name made `new Response` throw (500).
 */
export const contentDisposition = (name: string) => {
  const clean = name.replace(/[\r\n"\\/]/g, "").slice(0, 150) || "download";
  const ext = extname(clean).replace(/[^\x20-\x7e]/g, "");
  const base = clean.slice(0, clean.length - extname(clean).length).normalize("NFKD").replace(/[^\x20-\x7e]/g, "").replace(/\s+/g, "_").replace(/^[_.-]+|[_.-]+$/g, "");
  return `attachment; filename="${base || "video"}${ext}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
};

/** Stream a file with HTTP Range support (needed for video seeking in the Player). */
export const fileResponse = (file: string, range: string | null, download?: string): Response => {
  let st;
  try {
    st = statSync(file);
    if (!st.isFile()) throw new Error();
  } catch {
    return new Response("Not found", { status: 404 });
  }
  const ext = extname(file).toLowerCase();
  const type = TYPES[ext] ?? "application/octet-stream";
  const headers: Record<string, string> = {
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  };
  if (download) headers["Content-Disposition"] = contentDisposition(download);
  else if (FORCE_ATTACHMENT.has(ext)) headers["Content-Disposition"] = contentDisposition(basename(file));
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    const start = m && m[1] ? Number(m[1]) : 0;
    const end = m && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
    if (start >= st.size || start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${st.size}` } });
    headers["Content-Range"] = `bytes ${start}-${end}/${st.size}`;
    headers["Content-Length"] = String(end - start + 1);
    return new Response(Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream, { status: 206, headers });
  }
  headers["Content-Length"] = String(st.size);
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, { status: 200, headers });
};
