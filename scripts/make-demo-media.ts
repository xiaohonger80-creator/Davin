/**
 * Creates the demo media used by the demo composition and golden tests, with FFmpeg only:
 *   storage/assets/demo/clip.mp4   8 s 1280x720 animated test pattern (silent)
 *   storage/assets/demo/music.wav  14 s soft synth chord bed
 *   storage/assets/demo/voice.wav  9.5 s placeholder "voice" (tone pulses; real Khmer TTS comes in Phase 2)
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export const storageDir = resolve(process.env.KVAOS_STORAGE_DIR ?? "storage");
const out = join(storageDir, "assets", "demo");

const ff = (args: string[]) => execFileSync("ffmpeg", ["-y", "-v", "error", ...args], { stdio: "inherit" });

export const makeDemoMedia = (force = false) => {
  mkdirSync(out, { recursive: true });
  const clip = join(out, "clip.mp4");
  const music = join(out, "music.wav");
  const voice = join(out, "voice.wav");
  if (force || !existsSync(clip)) {
    ff(["-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=8", "-vf", "hue=h=t*20,format=yuv420p", "-c:v", "libx264", "-crf", "20", clip]);
  }
  if (force || !existsSync(music)) {
    ff([
      "-f", "lavfi", "-i", "sine=frequency=220:duration=14",
      "-f", "lavfi", "-i", "sine=frequency=277.18:duration=14",
      "-f", "lavfi", "-i", "sine=frequency=329.63:duration=14",
      "-filter_complex", "[0][1][2]amix=inputs=3,tremolo=f=2:d=0.4,volume=0.6,aformat=sample_rates=48000:channel_layouts=stereo",
      music,
    ]);
  }
  if (force || !existsSync(voice)) {
    ff([
      "-f", "lavfi", "-i", "sine=frequency=520:duration=9.5",
      "-af", "volume='if(lt(mod(t,0.5),0.3),0.9,0)':eval=frame,aformat=sample_rates=48000:channel_layouts=stereo",
      voice,
    ]);
  }
  return { clip, music, voice };
};

if (process.argv[1] && process.argv[1].endsWith("make-demo-media.ts")) {
  const files = makeDemoMedia(process.argv.includes("--force"));
  console.log("Demo media ready:", files);
}
