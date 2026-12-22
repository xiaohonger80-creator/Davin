import { describe, expect, it } from "vitest";
import type { CompositionDoc } from "./composition";
import { applyOps } from "./edit-ops";
import { checkComposition, lintKhmer, qcPassed } from "./qc";

const doc = (over: Partial<CompositionDoc> = {}): CompositionDoc =>
  ({
    id: "d",
    version: 1,
    title: "t",
    width: 1080,
    height: 1920,
    fps: 30,
    durationSec: 30,
    tracks: [
      {
        id: "v",
        name: "Shots",
        layers: [
          { id: "s1", name: "Shot 1", type: "video", startSec: 0, durationSec: 15, src: "asset:gen/a.mp4" },
          { id: "s2", name: "Shot 2", type: "video", startSec: 15, durationSec: 15, src: "asset:gen/b.mp4" },
        ],
      },
      {
        id: "t",
        name: "Text",
        layers: [
          { id: "hook", name: "Hook", type: "text", startSec: 0.2, durationSec: 3, box: { x: 100, y: 300, width: 880, height: 200 }, props: { text: "ដីល្អ ដំណាំល្អ" } },
          { id: "cta", name: "CTA", type: "text", startSec: 26, durationSec: 4, box: { x: 100, y: 1100, width: 880, height: 160 }, props: { text: "ចុចតំណភ្ជាប់ ដើម្បីកុម្ម៉ង់" } },
        ],
      },
    ],
    audio: [
      { id: "vo", kind: "voice", clips: [{ src: "asset:voice/a.wav", startSec: 0.3, durationSec: 29 }] },
      { id: "mu", kind: "music", clips: [{ src: "asset:gen/m.wav", startSec: 0, durationSec: 30 }], duckUnder: "vo", duckDb: -12 },
    ],
    fonts: [],
    ...over,
  }) as CompositionDoc;

describe("Khmer lint", () => {
  it("accepts correct Khmer", () => {
    expect(lintKhmer("ជីកំប៉ុសធម្មជាតិ ស្រូវល្អ").issues).toEqual([]);
  });
  it("finds a dangling subscript sign and a duplicated vowel, and fixes them", () => {
    const r = lintKhmer("ក្ ស្រូវវាា");
    expect(r.issues.some((i) => i.startsWith("subscript"))).toBe(true);
    expect(r.issues.some((i) => i.startsWith("two vowel"))).toBe(true);
    expect(lintKhmer(r.fixed).issues).toEqual([]);
  });
  it("removes zero-width joiners", () => {
    expect(lintKhmer("ក\u200Dខ").fixed).toBe("កខ");
  });
});

describe("QC rules", () => {
  it("a clean 9:16 ad passes", () => {
    const f = checkComposition(doc(), { targetDurationSec: 30, loudness: { integratedLufs: -14.2, truePeakDb: -1.5 } });
    expect(f.filter((x) => x.severity !== "minor")).toEqual([]);
    expect(qcPassed(f)).toBe(true);
  });

  it("flags length outside ±5 % and trims small overruns", () => {
    const f = checkComposition(doc({ durationSec: 32 }), { targetDurationSec: 30 }, ["length"]);
    expect(f).toHaveLength(1);
    expect(f[0]!.fix).toMatchObject({ kind: "ops", ops: [{ op: "set_duration", durationSec: 30 }] });
  });

  it("flags a missing hook and a missing CTA with fixes that make it pass", () => {
    const d = doc();
    d.tracks[1]!.layers = [{ id: "late", name: "Late title", type: "text", startSec: 5, durationSec: 3, box: { x: 100, y: 300, width: 880, height: 200 }, props: { text: "ចំណងជើង" } }];
    d.audio[0]!.clips[0]!.startSec = 4;
    const f = checkComposition(d, {}, ["hook_3s", "cta"]);
    expect(f.map((x) => x.rule).sort()).toEqual(["cta", "hook_3s"]);
    const ops = f.flatMap((x) => (x.fix?.kind === "ops" ? x.fix.ops : []));
    const fixed = applyOps(d, ops).doc;
    expect(checkComposition(fixed, {}, ["hook_3s", "cta"])).toEqual([]);
  });

  it("moves text out of the 9:16 unsafe bottom area", () => {
    const d = doc();
    d.tracks[1]!.layers[1]!.box = { x: 100, y: 1700, width: 880, height: 160 };
    const f = checkComposition(d, {}, ["safe_margins"]);
    expect(f).toHaveLength(1);
    const fixed = applyOps(d, (f[0]!.fix as unknown as { ops: never[] }).ops).doc;
    expect(checkComposition(fixed, {}, ["safe_margins"])).toEqual([]);
  });

  it("fixes broken Khmer in a text layer", () => {
    const d = doc();
    d.tracks[1]!.layers[0]!.props = { text: "ដីល្អ្ ដំណាំាា" };
    const f = checkComposition(d, {}, ["khmer_text"]);
    expect(f[0]).toMatchObject({ rule: "khmer_text", severity: "major", layerId: "hook" });
    const fixed = applyOps(d, (f[0]!.fix as unknown as { ops: never[] }).ops).doc;
    expect(checkComposition(fixed, {}, ["khmer_text"])).toEqual([]);
  });

  it("checks loudness and ducking", () => {
    const d = doc();
    delete d.audio[1]!.duckUnder;
    const f = checkComposition(d, { loudness: { integratedLufs: -20, truePeakDb: 0.4 } }, ["loudness"]);
    expect(f.map((x) => x.fix?.kind === "ops" && x.fix.ops[0]!.op).sort()).toEqual(["duck_music", "normalize_loudness"]);
    expect(f.find((x) => x.message_en.includes("LUFS"))!.severity).toBe("major"); // clipping
  });

  it("checks caption sync within ±120 ms", () => {
    const d = doc();
    d.tracks.push({ id: "captions", name: "Captions", layers: [{ id: "cap", name: "Captions", type: "caption", startSec: 0, durationSec: 30, props: { lines: [{ startSec: 0.5, endSec: 2, text: "ដីល្អ" }, { startSec: 3.0, endSec: 4, text: "ដំណាំល្អ" }] } }] });
    const words = [{ startSec: 0.45, endSec: 1, text: "ដីល្អ" }, { startSec: 2.6, endSec: 3.2, text: "ដំណាំល្អ" }];
    const f = checkComposition(d, { voiceWords: words }, ["caption_sync"]);
    expect(f).toHaveLength(1);
    expect(f[0]!.atSec).toBeCloseTo(3.0);
    expect(checkComposition(d, { voiceWords: [words[0]!, { ...words[1]!, startSec: 2.95 }] }, ["caption_sync"])).toEqual([]);
  });

  it("missing consent is a blocker; generated assets need an AI label; unlicensed music is major", () => {
    const f = checkComposition(doc(), {
      consentMissing: [{ entityId: "e1", name: "Dara" }],
      assets: { "asset:gen/a.mp4": { generated: true, model: "wan22-i2v" }, "asset:gen/m.wav": { generated: false } },
    });
    expect(f[0]!.severity).toBe("blocker");
    expect(f.map((x) => x.rule)).toEqual(expect.arrayContaining(["consent", "rights", "music_licence"]));
    expect(qcPassed(f)).toBe(false);
  });

  it("a planted broken hand becomes a regenerate fix for the right clip", () => {
    const f = checkComposition(doc(), { visual: [{ atSec: 17.2, kind: "bad_hands", confidence: 0.92 }] }, ["faces_hands"]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: "major", layerId: "s2", fix: { kind: "regenerate", layerId: "s2", src: "asset:gen/b.mp4" } });
  });
});
