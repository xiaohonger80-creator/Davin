/**
 * All timing in the platform is stored in SECONDS and converted to frames only at
 * render time. This keeps animation timing identical at 24, 30, 60 or 120 fps.
 */
export const toFrames = (seconds: number, fps: number): number => Math.round(seconds * fps);

export const toSeconds = (frames: number, fps: number): number => frames / fps;

/** Duration in frames, never less than 1 so Remotion sequences stay valid. */
export const durationFrames = (seconds: number, fps: number): number =>
  Math.max(1, toFrames(seconds, fps));

export const dbToGain = (db: number): number => Math.pow(10, db / 20);

export const clamp = (v: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, v));

export type EasingName = "linear" | "easeIn" | "easeOut" | "easeInOut";

export const ease = (name: EasingName | undefined, p: number): number => {
  const x = clamp(p, 0, 1);
  switch (name) {
    case "easeIn":
      return x * x * x;
    case "easeOut":
      return 1 - Math.pow(1 - x, 3);
    case "easeInOut":
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    default:
      return x;
  }
};

export type Keyframe = { t: number; v: number; ease?: EasingName };

/** Value of a keyframed property at time t (seconds, relative to layer start). */
export const sampleKeyframes = (frames: Keyframe[], t: number, fallback: number): number => {
  if (!frames || frames.length === 0) return fallback;
  const sorted = [...frames].sort((a, b) => a.t - b.t);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  if (t <= first.t) return first.v;
  if (t >= last.t) return last.v;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    if (t >= a.t && t <= b.t) {
      const p = b.t === a.t ? 1 : (t - a.t) / (b.t - a.t);
      return a.v + (b.v - a.v) * ease(b.ease ?? "easeInOut", p);
    }
  }
  return fallback;
};
