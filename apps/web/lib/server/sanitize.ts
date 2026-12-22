import { execFile } from "node:child_process";
import { openSync, readSync, closeSync, renameSync, rmSync, statSync } from "node:fs";
import { promisify } from "node:util";

const run = promisify(execFile);

/**
 * Upload hardening. An upload is never served as the user sent it:
 * 1. its first bytes must match its extension (a .png that is really HTML or an .exe is rejected);
 * 2. images are decoded and re-encoded (drops EXIF/GPS, ICC tricks and any payload appended to the file);
 * 3. audio/video are re-muxed with all metadata removed (streams copied, so a 500 MB file takes seconds).
 * Anything ffmpeg cannot decode is rejected.
 */
const head = (path: string, n = 32): Buffer => {
  const fd = openSync(path, "r");
  try {
    const b = Buffer.alloc(n);
    const read = readSync(fd, b, 0, n, 0);
    return b.subarray(0, read);
  } finally {
    closeSync(fd);
  }
};

const ascii = (b: Buffer, from: number, to: number) => b.subarray(from, to).toString("latin1");

/** True when the file's signature matches the extension. */
export const magicMatches = (path: string, ext: string): boolean => {
  const b = head(path);
  switch (ext) {
    case ".png": return b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case ".jpg":
    case ".jpeg": return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case ".webp": return ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP";
    case ".wav": return ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WAVE";
    case ".mp3": return ascii(b, 0, 3) === "ID3" || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0);
    case ".mp4":
    case ".mov":
    case ".m4a": return ["ftyp", "moov", "mdat", "wide", "free", "skip"].includes(ascii(b, 4, 8));
    case ".webm": return b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
    default: return false;
  }
};

const IMAGE_ARGS: Record<string, string[]> = {
  ".png": ["-c:v", "png"],
  ".jpg": ["-c:v", "mjpeg", "-q:v", "2"],
  ".jpeg": ["-c:v", "mjpeg", "-q:v", "2"],
  ".webp": ["-c:v", "libwebp", "-quality", "92"],
};

/** Re-encode / re-mux `path` in place. Throws when the file does not decode. */
export const sanitizeMedia = async (path: string, ext: string, kind: "video" | "image" | "audio"): Promise<{ bytes: number }> => {
  const tmp = `${path}.clean${ext}`;
  const common = ["-y", "-v", "error", "-i", path, "-map_metadata", "-1", "-map_chapters", "-1"];
  const args =
    kind === "image"
      ? [...common, "-frames:v", "1", ...(IMAGE_ARGS[ext] ?? []), tmp]
      : [...common, "-map", "0:v?", "-map", "0:a?", "-c", "copy", ...(ext === ".mp4" || ext === ".mov" || ext === ".m4a" ? ["-movflags", "+faststart"] : []), tmp];
  try {
    await run("ffmpeg", args, { timeout: 10 * 60_000, maxBuffer: 4 * 1024 * 1024 });
    renameSync(tmp, path);
    return { bytes: statSync(path).size };
  } catch (e) {
    rmSync(tmp, { force: true });
    throw new Error(`could not re-encode: ${(e as Error).message.split("\n")[0]}`);
  }
};
