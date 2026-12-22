import type { CompositionDoc } from "./composition";

/** Subtitle files from the composition's caption layers (times are relative to each layer's start). */

export type Cue = { startSec: number; endSec: number; text: string };

export const captionCues = (doc: CompositionDoc): Cue[] => {
  const cues: Cue[] = [];
  for (const t of doc.tracks) {
    if (t.hidden) continue;
    for (const l of t.layers) {
      if (l.type !== "caption" || l.hidden) continue;
      const lines = ((l.props as { lines?: Cue[] } | undefined)?.lines ?? []) as Cue[];
      const layerEnd = l.startSec + l.durationSec;
      for (const c of lines) {
        const startSec = Math.max(l.startSec, l.startSec + c.startSec);
        const endSec = Math.min(layerEnd, l.startSec + c.endSec, doc.durationSec);
        const text = String(c.text ?? "").trim();
        if (text && endSec > startSec) cues.push({ startSec, endSec, text });
      }
    }
  }
  cues.sort((a, b) => a.startSec - b.startSec);
  // Overlapping cues from two caption layers: end the earlier one when the next starts.
  for (let i = 0; i + 1 < cues.length; i++) if (cues[i]!.endSec > cues[i + 1]!.startSec) cues[i]!.endSec = cues[i + 1]!.startSec;
  return cues.filter((c) => c.endSec - c.startSec >= 0.04);
};

const stamp = (sec: number, sep: "," | ".") => {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3_600_000), m = Math.floor((ms % 3_600_000) / 60_000), s = Math.floor((ms % 60_000) / 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${sep}${String(ms % 1000).padStart(3, "0")}`;
};

export const toSrt = (cues: Cue[]) => cues.map((c, i) => `${i + 1}\n${stamp(c.startSec, ",")} --> ${stamp(c.endSec, ",")}\n${c.text}\n`).join("\n");
export const toVtt = (cues: Cue[]) => `WEBVTT\n\n${cues.map((c) => `${stamp(c.startSec, ".")} --> ${stamp(c.endSec, ".")}\n${c.text}\n`).join("\n")}`;
