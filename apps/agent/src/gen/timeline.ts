import { applyOps, type CompositionDoc, type EditOp } from "@kvaos/shared";
import { latestComposition, saveComposition } from "../project";

/** Storyboard rough cut: one "Shots" track, one item per shot (`shot_<id>`), placeholders until a clip is ready. */
export const SHOTS_TRACK = "shots";

type ShotLike = { id: string; idx: number; title: string; durationSec: number };

const placeholder = (s: ShotLike, startSec: number) => ({
  id: `shot_${s.id}`,
  name: `⏳ ${s.idx + 1}. ${s.title || "Shot"}`,
  type: "text" as const,
  startSec,
  durationSec: s.durationSec,
  label: "orange",
  props: { text: `Shot ${s.idx + 1} · generating…`, fontSize: 56, color: "#ffffff", placeholder: true, shotId: s.id },
});

const apply = async (projectId: string, ops: EditOp[], summary: string, by: string) => {
  const cur = await latestComposition(projectId);
  if (!cur) throw new Error("Project has no composition");
  const { doc, diff } = applyOps(cur.doc as CompositionDoc, ops, summary);
  return saveComposition(projectId, doc, by, diff.summary, diff);
};

/** Lays the shots out back to back (placeholders where no clip exists yet). Rebuilds the Shots track. */
export const buildRoughCut = async (projectId: string, shots: (ShotLike & { media?: { src: string; kind: "image" | "video" } | null })[], by = "storyboard") => {
  const cur = await latestComposition(projectId);
  if (!cur) throw new Error("Project has no composition");
  const doc = cur.doc as CompositionDoc;
  const ops: EditOp[] = [];
  const track = doc.tracks.find((t) => t.id === SHOTS_TRACK);
  if (track) {
    if (track.layers.length) ops.push({ op: "delete", ids: track.layers.map((l) => l.id) });
  } else ops.push({ op: "add_track", kind: "visual", trackId: SHOTS_TRACK, name: "Shots", index: 0 });
  let t = 0;
  for (const s of [...shots].sort((a, b) => a.idx - b.idx)) {
    const layer = s.media ? mediaLayer(s, t, s.media) : placeholder(s, t);
    ops.push({ op: "insert", trackId: SHOTS_TRACK, layer: layer as never });
    t += s.durationSec;
  }
  if (t > doc.durationSec) ops.push({ op: "set_duration", durationSec: Math.round(t * 1000) / 1000 });
  return apply(projectId, ops, `Rough cut: ${shots.length} shots`, by);
};

const mediaLayer = (s: ShotLike, startSec: number, m: { src: string; kind: "image" | "video" }) => ({
  id: `shot_${s.id}`,
  name: `${s.idx + 1}. ${s.title || "Shot"}`,
  type: m.kind,
  src: m.src,
  startSec,
  durationSec: s.durationSec,
  fit: "cover" as const,
  ...(m.kind === "video" ? { trimStartSec: 0, volume: 0 } : {}),
});

/** Swaps a finished clip into the rough cut at the shot's place (one undoable edit). */
export const swapIn = async (projectId: string, shot: ShotLike, media: { src: string; kind: "image" | "video" }, by = "storyboard") => {
  const cur = await latestComposition(projectId);
  if (!cur) return null;
  const doc = cur.doc as CompositionDoc;
  const track = doc.tracks.find((t) => t.id === SHOTS_TRACK);
  const old = track?.layers.find((l) => l.id === `shot_${shot.id}`);
  if (!track || !old) return null;
  const layer = mediaLayer({ ...shot, durationSec: old.durationSec }, old.startSec, media);
  return apply(projectId, [{ op: "delete", ids: [old.id] }, { op: "insert", trackId: SHOTS_TRACK, layer: layer as never }], `Shot ${shot.idx + 1} ready`, by);
};

/** Places one generated asset on the timeline (its own track, at `atSec`). */
export const placeAsset = async (projectId: string, a: { src: string; kind: "image" | "video" | "audio"; durationSec: number; atSec?: number; name?: string; audioKind?: "music" | "sfx" | "voice" }, by = "davin") => {
  const cur = await latestComposition(projectId);
  if (!cur) throw new Error("Project has no composition");
  const doc = cur.doc as CompositionDoc;
  const at = a.atSec ?? 0;
  const trackId = `gen_${Date.now().toString(36)}`;
  const id = `g${Date.now().toString(36)}`;
  if (a.kind === "audio") {
    const ops: EditOp[] = [
      { op: "add_track", kind: a.audioKind ?? "music", trackId, name: a.name ?? "Generated audio" },
      { op: "insert", trackId, clip: { id, src: a.src, startSec: at, durationSec: a.durationSec } as never },
    ];
    if (at + a.durationSec > doc.durationSec) ops.push({ op: "set_duration", durationSec: Math.round((at + a.durationSec) * 1000) / 1000 });
    const saved = await apply(projectId, ops, `Add ${a.name ?? "generated audio"}`, by);
    return { layerId: id, trackId, version: saved.version };
  }
  const ops: EditOp[] = [
    { op: "add_track", kind: "visual", trackId, name: "Generated" },
    { op: "insert", trackId, layer: { id, name: a.name ?? "Generated", type: a.kind, src: a.src, startSec: at, durationSec: a.durationSec, fit: "cover", ...(a.kind === "video" ? { volume: 0 } : {}) } as never },
  ];
  if (at + a.durationSec > doc.durationSec) ops.push({ op: "set_duration", durationSec: Math.round((at + a.durationSec) * 1000) / 1000 });
  const saved = await apply(projectId, ops, `Add ${a.name ?? "generated clip"}`, by);
  return { layerId: id, trackId, version: saved.version };
};
