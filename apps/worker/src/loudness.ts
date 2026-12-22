import { execFile } from "node:child_process";
import { renameSync, rmSync } from "node:fs";

export type Loudness = { integratedLufs: number; truePeakDb: number; lra: number };

const ff = (args: string[]) =>
  new Promise<string>((ok, fail) =>
    execFile("ffmpeg", ["-hide_banner", "-nostats", ...args], { maxBuffer: 50e6 }, (err, _out, errOut) =>
      err ? fail(new Error(`ffmpeg: ${String(errOut).slice(-400) || err.message}`)) : ok(String(errOut)),
    ),
  );

/** Integrated loudness (EBU R128), true peak and loudness range of a file's audio. */
export const measureLoudness = async (file: string): Promise<Loudness> => {
  const log = await ff(["-i", file, "-vn", "-af", "ebur128=peak=true", "-f", "null", "-"]);
  const summary = log.slice(log.lastIndexOf("Summary:"));
  const num = (re: RegExp) => {
    const m = summary.match(re);
    return m ? Number(m[1]) : NaN;
  };
  return { integratedLufs: num(/I:\s+(-?[\d.]+|-inf) LUFS/), truePeakDb: num(/Peak:\s+(-?[\d.]+|-inf) dBFS/), lra: num(/LRA:\s+(-?[\d.]+) LU/) };
};

/**
 * Two-pass loudnorm to `targetLufs` (true peak ≤ -1 dBTP), in place. The video stream is copied untouched.
 * Silent audio (below -60 LUFS) is left alone: there is nothing to normalise.
 */
export const normalizeLoudness = async (file: string, targetLufs: number, audioBitrate = "320k"): Promise<{ before: Loudness; after: Loudness }> => {
  const before = await measureLoudness(file);
  if (!Number.isFinite(before.integratedLufs) || before.integratedLufs < -60) return { before, after: before };
  const target = `I=${targetLufs}:TP=-1:LRA=11`;
  const pass1 = await ff(["-i", file, "-vn", "-af", `loudnorm=${target}:print_format=json`, "-f", "null", "-"]);
  const json = JSON.parse(pass1.slice(pass1.lastIndexOf("{"), pass1.lastIndexOf("}") + 1)) as Record<string, string>;
  const measured = `measured_I=${json.input_i}:measured_TP=${json.input_tp}:measured_LRA=${json.input_lra}:measured_thresh=${json.input_thresh}:offset=${json.target_offset}:linear=true`;
  const tmp = file.replace(/(\.\w+)$/, ".loud$1");
  try {
    await ff(["-y", "-i", file, "-map", "0", "-c:v", "copy", "-af", `loudnorm=${target}:${measured}`, "-ar", "48000", "-c:a", "aac", "-b:a", audioBitrate, "-movflags", "+faststart", tmp]);
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
  return { before, after: await measureLoudness(file) };
};

/** Two-pass loudnorm of an audio file into a 48 kHz / 24-bit WAV (the master mix). Silence is copied as is. */
export const loudnormToWav = async (input: string, output: string, targetLufs: number): Promise<{ before: Loudness; after: Loudness }> => {
  const before = await measureLoudness(input);
  if (!Number.isFinite(before.integratedLufs) || before.integratedLufs < -60) {
    await ff(["-y", "-i", input, "-ar", "48000", "-c:a", "pcm_s24le", output]);
    return { before, after: before };
  }
  const target = `I=${targetLufs}:TP=-1:LRA=11`;
  const pass1 = await ff(["-i", input, "-af", `loudnorm=${target}:print_format=json`, "-f", "null", "-"]);
  const json = JSON.parse(pass1.slice(pass1.lastIndexOf("{"), pass1.lastIndexOf("}") + 1)) as Record<string, string>;
  const measured = `measured_I=${json.input_i}:measured_TP=${json.input_tp}:measured_LRA=${json.input_lra}:measured_thresh=${json.input_thresh}:offset=${json.target_offset}:linear=true`;
  await ff(["-y", "-i", input, "-af", `loudnorm=${target}:${measured}`, "-ar", "48000", "-c:a", "pcm_s24le", output]);
  return { before, after: await measureLoudness(output) };
};