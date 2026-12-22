import { execFileSync } from "node:child_process";

export type ProbeResult = {
  durationSec: number;
  sizeBytes: number;
  video?: { codec: string; width: number; height: number; fps: number; pixFmt?: string; profile?: string; frames?: number; durationSec?: number };
  audio?: { codec: string; sampleRate: number; channels: number; durationSec?: number };
};

/** Exact number of video frames (counts packets; slower than the header but always right). */
export const countFrames = (file: string): number => {
  const out = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", file], { encoding: "utf8" });
  return Number(out.trim().split(/\s+/)[0]);
};

const ratio = (r: string | undefined): number => {
  if (!r) return 0;
  const [a, b] = r.split("/").map(Number);
  return b ? a! / b : Number(a);
};

/** ffprobe a media file (uses the ffprobe on PATH). */
export const probe = (file: string): ProbeResult => {
  const json = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_format", "-show_streams", "-of", "json", file],
    { encoding: "utf8" },
  );
  const data = JSON.parse(json) as {
    format: { duration?: string; size?: string };
    streams: Array<{
      codec_type: string;
      codec_name: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      pix_fmt?: string;
      profile?: string;
      nb_frames?: string;
      duration?: string;
      sample_rate?: string;
      channels?: number;
    }>;
  };
  const v = data.streams.find((s) => s.codec_type === "video");
  const a = data.streams.find((s) => s.codec_type === "audio");
  return {
    durationSec: Number(data.format.duration ?? 0),
    sizeBytes: Number(data.format.size ?? 0),
    video: v
      ? {
          codec: v.codec_name,
          width: v.width ?? 0,
          height: v.height ?? 0,
          fps: Math.round(ratio(v.avg_frame_rate || v.r_frame_rate) * 1000) / 1000,
          pixFmt: v.pix_fmt,
          profile: v.profile,
          frames: v.nb_frames ? Number(v.nb_frames) : undefined,
          durationSec: v.duration ? Number(v.duration) : undefined,
        }
      : undefined,
    audio: a
      ? { codec: a.codec_name, sampleRate: Number(a.sample_rate ?? 0), channels: a.channels ?? 0, durationSec: a.duration ? Number(a.duration) : undefined }
      : undefined,
  };
};
