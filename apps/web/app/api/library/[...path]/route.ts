import { createReadStream, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { libraryDir } from "@kvaos/agent";
import { guardUser } from "@/lib/server/gen";

const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".mp4": "video/mp4", ".webm": "video/webm", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".ogg": "audio/ogg" };

/** Serves the signed-in user's own workspace Library files (reference images, voice samples). Consent recordings are never served. */
export async function GET(_: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const g = await guardUser();
  if (g.error) return g.error;
  const parts = (await params).path;
  if (!parts.length || parts[0] === "consent" || parts.some((p) => p === ".." || p.includes("\\") || p.startsWith("."))) return new Response("Not found", { status: 404 });
  const root = resolve(libraryDir(g.user.workspaceId));
  const file = resolve(root, ...parts);
  if (!file.startsWith(root + sep)) return new Response("Not found", { status: 404 });
  let size = 0;
  try {
    const st = statSync(file);
    if (!st.isFile()) throw new Error();
    size = st.size;
  } catch {
    return new Response("Not found", { status: 404 });
  }
  const stream = Readable.toWeb(createReadStream(file)) as ReadableStream;
  return new Response(stream, { headers: { "Content-Type": MIME[extname(file).toLowerCase()] ?? "application/octet-stream", "Content-Length": String(size), "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
}