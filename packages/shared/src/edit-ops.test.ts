import { describe, expect, it } from "vitest";
import { applyOps, EditError, findItem, type CompositionDoc, type Layer } from "./index";

/** 30 fps, 10 s: a background, two video clips back to back, a title, captions, voice + music. */
const base = (): CompositionDoc => ({
  id: "p1",
  version: 1,
  title: "t",
  width: 1920,
  height: 1080,
  fps: 30,
  durationSec: 10,
  fonts: [],
  markers: [{ id: "m1", atSec: 7, label: "end" }],
  tracks: [
    { id: "bg", name: "", layers: [{ id: "bg1", name: "", type: "gradient", startSec: 0, durationSec: 10, keyframes: { opacity: [{ t: 1, v: 1 }, { t: 6, v: 0.5 }] } }] },
    {
      id: "main",
      name: "",
      layers: [
        { id: "v1", name: "", type: "video", src: "asset:a.mp4", startSec: 0, durationSec: 4, trimStartSec: 1 },
        { id: "v2", name: "", type: "video", src: "asset:b.mp4", startSec: 4, durationSec: 6 },
      ],
    },
    { id: "titles", name: "", layers: [{ id: "title", name: "Title", type: "text", startSec: 0.5, durationSec: 3, box: { x: 160, y: 100, width: 1600, height: 200 }, props: { text: "សួស្តី", fontSize: 80, color: "#fff" } }] },
    {
      id: "captions",
      name: "",
      layers: [
        {
          id: "cap",
          name: "",
          type: "caption",
          startSec: 0,
          durationSec: 10,
          props: { lines: [{ startSec: 0, endSec: 2, text: "a" }, { startSec: 2, endSec: 3, text: "b" }, { startSec: 5, endSec: 8, text: "c" }] },
        },
      ],
    },
  ],
  audio: [
    { id: "voice", kind: "voice", clips: [{ id: "vo1", src: "asset:vo.wav", startSec: 1, durationSec: 5 }] },
    { id: "music", kind: "music", clips: [{ src: "asset:m.wav", startSec: 0, durationSec: 10 }] },
  ],
});

const layer = (d: CompositionDoc, id: string) => findItem(d, id).item as Layer;

describe("edit ops", () => {
  it("gives audio clips ids and reports a readable diff", () => {
    const { doc, diff } = applyOps(base(), [{ op: "update", id: "title", patch: { props: { color: "#FFD700", fontSize: 160 } } }]);
    expect(doc.audio[1]!.clips[0]!.id).toBe("music-c1");
    expect(layer(doc, "title").props).toEqual({ text: "សួស្តី", fontSize: 160, color: "#FFD700" });
    expect(diff.summary).toBe("Edit title (props)");
    // Only the title changed (the new clip id on the music track is not reported as a change).
    expect(diff.changes).toEqual([{ id: "title", kind: "changed", fields: ["props"] }]);
  });

  it("split keeps the media position, partitions keyframes and captions", () => {
    const { doc } = applyOps(base(), [{ op: "split", atSec: 2, ids: ["v1", "bg1", "cap"] }]);
    const main = doc.tracks[1]!.layers;
    expect(main.map((l) => [l.id, l.startSec, l.durationSec, l.trimStartSec])).toEqual([
      ["v1", 0, 2, 1],
      ["v1-2", 2, 2, 3],
      ["v2", 4, 6, undefined],
    ]);
    const bg = doc.tracks[0]!.layers;
    expect(bg[0]!.keyframes!.opacity).toEqual([{ t: 1, v: 1 }]);
    expect(bg[1]!.keyframes!.opacity).toEqual([{ t: 4, v: 0.5 }]);
    const caps = doc.tracks[3]!.layers;
    expect(caps[0]!.props!.lines).toEqual([{ startSec: 0, endSec: 2, text: "a" }]);
    expect(caps[1]!.props!.lines).toEqual([{ startSec: 0, endSec: 1, text: "b" }, { startSec: 3, endSec: 6, text: "c" }]);
  });

  it("split with a playback rate advances the media by rate × time", () => {
    const { doc } = applyOps(base(), [{ op: "update", id: "v2", patch: { playbackRate: 2 } }, { op: "split", atSec: 5, ids: ["v2"] }]);
    expect(layer(doc, "v2-2").trimStartSec).toBe(2);
  });

  it("ripple delete of a range closes the gap on every track and shifts markers", () => {
    const { doc, diff } = applyOps(base(), [{ op: "ripple_delete", ranges: [{ startSec: 3, endSec: 5 }] }]);
    expect(doc.durationSec).toBe(8);
    expect(diff.summary).toBe("Ripple delete 1 range, −2.0 s");
    const main = doc.tracks[1]!.layers.map((l) => [l.id, l.startSec, l.durationSec, l.trimStartSec]);
    // v1 0..4 loses 3..4, v2 4..10 loses 4..5 and moves to 3.
    expect(main).toEqual([
      ["v1", 0, 3, 1],
      ["v2", 3, 5, 1],
    ]);
    // Background spans the cut: it gets shorter, its keyframe after the cut moves left.
    expect(layer(doc, "bg1").durationSec).toBe(8);
    expect(layer(doc, "bg1").keyframes!.opacity).toEqual([{ t: 1, v: 1 }, { t: 4, v: 0.5 }]);
    // Caption "c" (5..8) moves to 3..6; "b" (2..3) is untouched.
    expect(layer(doc, "cap").props!.lines).toEqual([{ startSec: 0, endSec: 2, text: "a" }, { startSec: 2, endSec: 3, text: "b" }, { startSec: 3, endSec: 6, text: "c" }]);
    // Title 0.5..3.5 is cut at 3.
    expect(layer(doc, "title").durationSec).toBe(2.5);
    // Voice 1..6 covers the range: it is cut in two, the right part continues from 3 s with trim +4 s.
    const vo = doc.audio[0]!.clips.map((c) => [c.id, c.startSec, c.durationSec, c.trimStartSec ?? 0]);
    expect(vo).toEqual([
      ["vo1", 1, 2, 0],
      ["vo1-2", 3, 1, 4],
    ]);
    expect(doc.markers).toEqual([{ id: "m1", atSec: 5, label: "end" }]);
  });

  it("several ranges are applied last-to-first and merged when they overlap", () => {
    const { doc } = applyOps(base(), [{ op: "ripple_delete", ranges: [{ startSec: 1, endSec: 2 }, { startSec: 6, endSec: 7 }, { startSec: 6.5, endSec: 7.5 }] }]);
    expect(doc.durationSec).toBe(7.5);
    expect(doc.markers).toEqual([]);
    // Media that covers a cut becomes two pieces (the cut content is gone, the rest plays on).
    expect(doc.tracks[1]!.layers.map((l) => [l.startSec, l.durationSec, l.trimStartSec ?? 0])).toEqual([
      [0, 1, 1],
      [1, 2, 3],
      [3, 2, 0],
      [5, 2.5, 3.5],
    ]);
  });

  it("ripple delete by id closes the gap on that track only", () => {
    const { doc } = applyOps(base(), [{ op: "ripple_delete", ids: ["v1"] }]);
    expect(doc.tracks[1]!.layers.map((l) => [l.id, l.startSec])).toEqual([["v2", 0]]);
    expect(layer(doc, "title").startSec).toBe(0.5);
    expect(doc.durationSec).toBe(10);
  });

  it("trim start of media moves the in-point; ripple trim end pulls later clips", () => {
    let { doc } = applyOps(base(), [{ op: "trim", id: "v1", side: "start", toSec: 1 }]);
    expect([layer(doc, "v1").startSec, layer(doc, "v1").durationSec, layer(doc, "v1").trimStartSec]).toEqual([1, 3, 2]);
    ({ doc } = applyOps(base(), [{ op: "trim", id: "v1", side: "end", toSec: 3, ripple: true }]));
    expect(layer(doc, "v2").startSec).toBe(3);
    expect(() => applyOps(base(), [{ op: "trim", id: "v2", side: "start", toSec: 3 }])).toThrow(/before the start of the media/);
  });

  it("insert with ripple splits and pushes the track; overwrite replaces the range", () => {
    const clip = { id: "v3", name: "", type: "video" as const, src: "asset:c.mp4", startSec: 2, durationSec: 1 };
    let { doc } = applyOps(base(), [{ op: "insert", trackId: "main", layer: clip, ripple: true }]);
    expect(doc.tracks[1]!.layers.map((l) => [l.id, l.startSec, l.durationSec])).toEqual([
      ["v1", 0, 2],
      ["v3", 2, 1],
      ["v1-2", 3, 2],
      ["v2", 5, 6],
    ]);
    expect(doc.durationSec).toBe(11);
    ({ doc } = applyOps(base(), [{ op: "overwrite", trackId: "main", layer: { ...clip, startSec: 3.5, durationSec: 1 } }]));
    expect(doc.tracks[1]!.layers.map((l) => [l.id, l.startSec, l.durationSec, l.trimStartSec])).toEqual([
      ["v1", 0, 3.5, 1],
      ["v3", 3.5, 1, undefined],
      ["v2", 4.5, 5.5, 0.5],
    ]);
  });

  it("audio inserts need a duration", () => {
    expect(() => applyOps(base(), [{ op: "insert", trackId: "voice", clip: { src: "asset:x.wav", startSec: 8 } }])).toThrow(/durationSec/);
  });

  it("set_speed scales the duration and can ripple", () => {
    const { doc } = applyOps(base(), [{ op: "set_speed", id: "v1", rate: 2, ripple: true }]);
    expect([layer(doc, "v1").durationSec, layer(doc, "v1").playbackRate, layer(doc, "v2").startSec]).toEqual([2, 2, 2]);
  });

  it("move, duplicate, delete, locked tracks", () => {
    let { doc } = applyOps(base(), [{ op: "move", id: "title", toSec: 2 }, { op: "duplicate", id: "title" }]);
    expect(layer(doc, "title-2").startSec).toBe(5);
    ({ doc } = applyOps(doc, [{ op: "delete", ids: ["title-2"] }]));
    expect(() => findItem(doc, "title-2")).toThrow(EditError);
    ({ doc } = applyOps(doc, [{ op: "track_update", trackId: "titles", patch: { locked: true } }]));
    expect(() => applyOps(doc, [{ op: "move", id: "title", toSec: 0 }])).toThrow(/locked/);
    // A ripple delete leaves locked tracks alone.
    ({ doc } = applyOps(doc, [{ op: "ripple_delete", ranges: [{ startSec: 0, endSec: 1 }] }]));
    expect(layer(doc, "title").startSec).toBe(2);
  });

  it("set_fps snaps every time to the new frame grid", () => {
    const d = base();
    (d.tracks[2]!.layers[0]! as Layer).startSec = 0.51; // 15.3 frames at 30 fps
    const { doc } = applyOps(d, [{ op: "set_fps", fps: 24 }]);
    expect(doc.fps).toBe(24);
    expect(layer(doc, "title").startSec).toBe(0.5); // 12 frames at 24 fps
    for (const t of doc.tracks) for (const l of t.layers) expect(Math.abs(l.startSec * 24 - Math.round(l.startSec * 24))).toBeLessThan(1e-6);
    // Edits after an fps change snap to the new grid: 1.01 s → 24 frames = 1 s.
    const r = applyOps(doc, [{ op: "split", atSec: 1.01, ids: ["v1"] }]);
    expect(layer(r.doc, "v1").durationSec).toBe(1);
  });

  it("transitions, effects, keyframes, looks, captions, markers, reframe, loudness, ducking", () => {
    const { doc, diff } = applyOps(base(), [
      { op: "add_transition", id: "v2", side: "in", type: "fade", durationSec: 0.4 },
      { op: "add_transition", id: "vo1", side: "both", type: "fade", durationSec: 0.2 },
      { op: "add_effect", id: "v1", effect: { type: "blur", value: 4 } },
      { op: "keyframe", id: "title", prop: "scale", t: 0, v: 0.9 },
      { op: "keyframe", id: "title", prop: "scale", t: 1, v: 1, ease: "easeOut" },
      { op: "apply_lut", name: "warm", intensity: 0.6 },
      { op: "add_captions", lines: [{ startSec: 1, endSec: 2, text: "x" }], trackId: "subs" },
      { op: "mark", atSec: 2.01, label: "beat" },
      { op: "normalize_loudness", targetLufs: -14 },
      { op: "duck_music", trackId: "music", underTrackId: "voice", db: -10 },
      { op: "reframe", width: 1080, height: 1920 },
    ]);
    expect(layer(doc, "v2").enter).toEqual({ type: "fade", durationSec: 0.4 });
    expect(findItem(doc, "vo1").item).toMatchObject({ fadeInSec: 0.2, fadeOutSec: 0.2 });
    expect(layer(doc, "v1").effects).toEqual([{ type: "blur", value: 4 }]);
    expect(layer(doc, "title").keyframes!.scale).toEqual([{ t: 0, v: 0.9 }, { t: 1, v: 1, ease: "easeOut" }]);
    expect(layer(doc, "v1").lut).toEqual({ name: "warm", intensity: 0.6 });
    expect(doc.tracks.find((t) => t.id === "subs")!.layers[0]!.props!.lines).toEqual([{ startSec: 1, endSec: 2, text: "x" }]);
    expect(doc.markers!.map((m) => m.atSec)).toEqual([2, 7]);
    expect(doc.loudnessLufs).toBe(-14);
    expect(doc.audio[1]).toMatchObject({ duckUnder: "voice", duckDb: -10 });
    // Reframe 16:9 → 9:16: title box keeps its centre, scales by 0.5625, font too.
    expect([doc.width, doc.height]).toEqual([1080, 1920]);
    // Centre (960, 200) of 1920×1080 → (540, 355.6) of 1080×1920; size × 0.5625.
    expect(layer(doc, "title").box).toEqual({ x: 90, y: 299, width: 900, height: 113 });
    expect(layer(doc, "title").props!.fontSize).toBe(45);
    expect(diff.changes.some((c) => c.id === "(doc)")).toBe(true);
  });

  it("rejects bad ops and invalid results without changing the input", () => {
    const d = base();
    const before = JSON.stringify(d);
    expect(() => applyOps(d, [{ op: "nope" }])).toThrow(/op 0/);
    expect(() => applyOps(d, [{ op: "update", id: "missing", patch: {} }])).toThrow(/No layer or audio clip/);
    expect(() => applyOps(d, [{ op: "update", id: "v1", patch: { src: null } }])).toThrow(/invalid/);
    expect(JSON.stringify(d)).toBe(before);
  });
});
