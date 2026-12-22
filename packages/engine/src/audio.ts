import { dbToGain, type AudioClip, type AudioTrack, type CompositionDoc } from "@kvaos/shared";

const RAMP = 0.3; // ducking attack/release in seconds

/** 0..1 amount of ducking at absolute time t, from the clips of the track we duck under. */
export const duckAmount = (doc: CompositionDoc, track: AudioTrack, t: number): number => {
  if (!track.duckUnder) return 0;
  const under = doc.audio.find((a) => a.id === track.duckUnder);
  if (!under || under.muted) return 0;
  let amount = 0;
  for (const c of under.clips) {
    if (c.durationSec === undefined) continue; // unknown length: cannot duck reliably
    const s = c.startSec;
    const e = c.startSec + c.durationSec;
    let a = 0;
    if (t >= s && t <= e) a = 1;
    else if (t < s && t > s - RAMP) a = 1 - (s - t) / RAMP;
    else if (t > e && t < e + RAMP) a = 1 - (t - e) / RAMP;
    amount = Math.max(amount, a);
  }
  return amount;
};

/** Linear gain for a clip at absolute time t (seconds). */
export const clipGain = (doc: CompositionDoc, track: AudioTrack, clip: AudioClip, t: number): number => {
  if (track.muted) return 0;
  let gain = dbToGain((track.gainDb ?? 0) + (clip.gainDb ?? 0));
  const local = t - clip.startSec;
  if (clip.fadeInSec && local < clip.fadeInSec) gain *= Math.max(0, local / clip.fadeInSec);
  if (clip.fadeOutSec && clip.durationSec !== undefined) {
    const remaining = clip.durationSec - local;
    if (remaining < clip.fadeOutSec) gain *= Math.max(0, remaining / clip.fadeOutSec);
  }
  const duck = duckAmount(doc, track, t);
  if (duck > 0) gain *= dbToGain((track.duckDb ?? -12) * duck);
  return Math.max(0, Math.min(1, gain));
};
