import { execFile } from "node:child_process";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { getDb, newId, tables } from "@kvaos/db";
import { assetsDir } from "../project";
import { synthesize, type Gender, type SynthOutcome, type TtsProvider, type TtsProviderId } from "./tts";

const run = (cmd: string, args: string[]) =>
  new Promise<string>((ok, fail) => execFile(cmd, args, { maxBuffer: 10e6 }, (err, out, errOut) => (err ? fail(new Error(`${cmd}: ${String(errOut).slice(-300) || err.message}`)) : ok(String(out)))));

/**
 * Speaks `text`, converts it to 48 kHz stereo WAV (what the renderer mixes best) and saves it as a project asset.
 * Returns the asset path to use as `asset:<path>` in an audio clip, its exact duration and word timings.
 */
export const generateVoice = async (
  projectId: string,
  req: { text: string; voice?: string; gender?: Gender; prefer?: TtsProviderId },
  providers?: TtsProvider[],
): Promise<{ path: string; durationSec: number; outcome: Omit<SynthOutcome, "audio"> }> => {
  const outcome = await synthesize(req, providers);
  const id = newId("vo");
  const dir = join(assetsDir(projectId), "voice");
  await mkdir(dir, { recursive: true });
  const raw = join(dir, `${id}.src.${outcome.ext}`);
  const wav = join(dir, `${id}.wav`);
  await writeFile(raw, outcome.audio);
  try {
    await run("ffmpeg", ["-y", "-v", "error", "-i", raw, "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", wav]);
  } finally {
    await rm(raw, { force: true });
  }
  const durationSec = Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav])).trim());
  const path = `voice/${id}.wav`;
  const { stat } = await import("node:fs/promises");
  await (await getDb()).insert(tables.assets).values({
    id: newId("ast"),
    projectId,
    kind: "audio",
    path,
    originalName: `${outcome.provider}-${outcome.voice}.wav`,
    mime: "audio/wav",
    sizeBytes: (await stat(wav)).size,
    // The full text (and word timings when the provider gives them) feed the Studio's transcript editing.
    meta: { durationSec, tts: { provider: outcome.provider, voice: outcome.voice, text: req.text.slice(0, 5000), words: outcome.words?.slice(0, 5000) } },
  });
  const { audio: _a, ...rest } = outcome;
  return { path, durationSec, outcome: rest };
};
