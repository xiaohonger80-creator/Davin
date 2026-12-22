import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const TMP = mkdtempSync(join(tmpdir(), "kvaos-pipe-"));
process.env.KVAOS_STORAGE_DIR = TMP;
const { getDb, tables, eq, history, newId } = await import("@kvaos/db");
const { makeDemoComposition } = await import("@kvaos/shared");
const { assetsDir, saveComposition, latestComposition } = await import("./project");
const { ensureBeatMap, snapCutsToBeats, podcastToClips, dubPrepare, dubApprove, dubApply, storeTranscript } = await import("./pipelines");
const { listVariants, createVariant, switchVariant, compareVariants, variantDoc } = await import("./variants");

const ff = (...a: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);
let n = 0;
const newProject = async () => {
  const db = await getDb();
  const ws = `ws_p${++n}`, pid = `prj_p${n}`;
  await db.insert(tables.workspaces).values({ id: ws, name: "t", dailyCapCredits: 500 });
  await db.insert(tables.projects).values({ id: pid, workspaceId: ws, title: "t", budgetCredits: 0 });
  await saveComposition(pid, makeDemoComposition({ id: pid, title: "t" }), "test");
  return { ws, pid };
};
const addAsset = async (pid: string, rel: string, kind: "audio" | "video", make: (file: string) => void, meta: Record<string, unknown> = {}) => {
  const file = join(assetsDir(pid), rel);
  mkdirSync(join(file, ".."), { recursive: true });
  make(file);
  await (await getDb()).insert(tables.assets).values({ id: newId("ast"), projectId: pid, kind, path: rel, originalName: rel, mime: kind === "audio" ? "audio/wav" : "video/mp4", sizeBytes: statSync(file).size, meta });
  return `asset:${rel}`;
};

beforeAll(async () => {
  await getDb("memory://");
});

describe("beats", () => {
  it("measures the music once and moves clip cuts onto beats (one undoable version)", async () => {
    const { pid } = await newProject();
    const music = await addAsset(pid, "uploads/song.wav", "audio", (f) => ff("-f", "lavfi", "-i", "aevalsrc='0.9*sin(2*PI*90*t)*exp(-30*mod(t,0.5))':s=22050:d=16", f));
    const doc = (await latestComposition(pid))!.doc;
    doc.durationSec = 9;
    doc.tracks = [{ id: "shots", name: "Shots", layers: [
      { id: "a", name: "a", type: "image", startSec: 0, durationSec: 2.88, src: "x" },
      { id: "b", name: "b", type: "image", startSec: 2.88, durationSec: 3.2, src: "y" },
      { id: "c", name: "c", type: "image", startSec: 6.08, durationSec: 2.92, src: "z" },
    ] }] as never;
    doc.audio = [{ id: "music", kind: "music", clips: [{ src: music, startSec: 0, durationSec: 9 }] }];
    await saveComposition(pid, doc, "test");
    const bm = await ensureBeatMap(pid, music);
    expect(Math.abs(bm.bpm - 120)).toBeLessThan(2);
    const r = await snapCutsToBeats(pid, "shots");
    expect(r.moved).toBe(2);
    const after = (await latestComposition(pid))!.doc.tracks[0]!.layers.map((l) => l.startSec);
    for (const s of after.slice(1)) expect(Math.abs(s - Math.round(s * 2) / 2)).toBeLessThan(0.06);
    const [m] = await (await getDb()).select().from(tables.assets).where(eq(tables.assets.path, "uploads/song.wav"));
    expect((m!.meta as { beatMap?: unknown }).beatMap).toBeTruthy();
  }, 60_000);
});

describe("variants", () => {
  it("keeps separate heads and undo per variant, sharing the project's assets", async () => {
    const { pid } = await newProject();
    expect((await listVariants(pid)).map((v) => v.name)).toEqual(["A"]);
    const a = (await listVariants(pid))[0]!;
    const b = await createVariant(pid, { note: "faster hook" });
    expect(b.name).toBe("B");
    const docB = (await latestComposition(pid))!.doc;
    await saveComposition(pid, { ...docB, durationSec: 7 }, "user", "shorter B");
    await switchVariant(pid, a.id);
    expect((await latestComposition(pid))!.doc.durationSec).not.toBe(7);
    await switchVariant(pid, b.id);
    expect((await latestComposition(pid))!.doc.durationSec).toBe(7);
    await history.undo(await getDb(), pid);
    expect((await latestComposition(pid))!.version).toBe(b.version);
    const cmp = await compareVariants(pid);
    expect(cmp.map((c) => [c.name, c.active])).toEqual([["A", false], ["B", true]]);
    expect((await variantDoc(pid, a.id))!.durationSec).not.toBe(7);
  });
});

describe("podcast → clips", () => {
  it("ranks clips, reframes to 9:16 and makes each one a variant with hook and captions", async () => {
    const { pid } = await newProject();
    const lines = [
      "Welcome back to the show.", "Today we visit a farm near Battambang.", "The road there was long and dusty.",
      "Why do most compost piles fail?", "The biggest mistake is too much water.", "Keep it like a squeezed sponge and turn it every 3 days.", "Then you get rich soil in 6 weeks.",
      "anyway", "we should take a break now.", "After the break we talk about rice prices.", "Prices went up 20 percent this year.", "Farmers who used compost saved money.",
    ];
    const words = lines.flatMap((l, i) => {
      const ws = l.split(" ");
      return ws.map((w, k) => ({ text: w, startSec: i * 6 + (k * 5.4) / ws.length, endSec: i * 6 + ((k + 1) * 5.4) / ws.length }));
    });
    const video = await addAsset(pid, "uploads/talk.mp4", "video", (f) => ff("-f", "lavfi", "-i", "color=c=0x203040:s=640x360:r=10:d=72", "-f", "lavfi", "-i", "color=c=0xE0AC69:s=60x80:r=10:d=72", "-filter_complex", "[0][1]overlay=x=420:y=90", "-pix_fmt", "yuv420p", f), { durationSec: 72, transcript: { words } });
    const clips = await podcastToClips(pid, video, { count: 2, minSec: 15, maxSec: 30 });
    expect(clips).toHaveLength(2);
    expect(clips[0]!.hook).toMatch(/^Why do most compost/);
    const doc = (await variantDoc(pid, clips[0]!.variantId))!;
    expect([doc.width, doc.height]).toEqual([1080, 1920]);
    const v = doc.tracks[0]!.layers[0]!;
    expect(v.trimStartSec).toBeCloseTo(clips[0]!.startSec, 3);
    // The subject sits right of centre → the picture is shifted left.
    const x = v.keyframes?.x?.[0]?.v ?? v.transform?.x ?? 0;
    expect(x).toBeLessThan(0);
    expect(doc.tracks.find((t) => t.id === "captions")!.layers[0]!.props!.lines).toBeTruthy();
    expect((await listVariants(pid)).length).toBe(3);
  }, 60_000);
});

describe("dubbing", () => {
  it("prepare → review → apply: voice lines at the original times, captions, lip-sync pieces, new variant", async () => {
    const { pid } = await newProject();
    const video = await addAsset(pid, "uploads/en.mp4", "video", (f) => ff("-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=40", "-f", "lavfi", "-i", "sine=f=220:d=40", "-shortest", "-pix_fmt", "yuv420p", f), { durationSec: 40 });
    await expect(dubPrepare(pid, video, "km", async (l) => l)).rejects.toThrow(/transcribe/);
    await storeTranscript(pid, video, "Hello and welcome. Today we make compost. It is easy. Turn it every three days. Thank you for watching.", "test");
    const segs = await dubPrepare(pid, video, "km", async (l) => l.map((x, i) => `បន្ទាត់ ${i + 1}: ${x.length}`));
    expect(segs.length).toBeGreaterThanOrEqual(3);
    await expect(dubApply(pid, video, { voice: async () => ({ path: "", durationSec: 1 }) })).rejects.toThrow(/approved/);
    await dubApprove(pid, video, [{ index: 0, text: "សួស្តី និងស្វាគមន៍" }]);
    let voiceCalls = 0;
    const lipsyncCalls: string[] = [];
    const r = await dubApply(pid, video, {
      voice: async (text, i) => {
        voiceCalls++;
        const rel = `voice/dub${i}.wav`;
        await addAsset(pid, rel, "audio", (f) => ff("-f", "lavfi", "-i", `sine=f=${300 + i * 50}:d=${i === 1 ? 15 : 1.5}`, "-ar", "48000", "-ac", "2", f));
        return { path: rel, durationSec: i === 1 ? 15 : 1.5 };
      },
      lipsync: async (videoSrc, audioSrc) => {
        lipsyncCalls.push(videoSrc);
        expect(audioSrc).toMatch(/^asset:work\//);
        return "asset:uploads/en.mp4";
      },
    });
    expect(voiceCalls).toBe(segs.length);
    expect(lipsyncCalls).toHaveLength(2); // 40 s → two 30 s pieces at most
    expect(r.lipsynced).toBe(2);
    expect(r.overruns.length).toBeGreaterThanOrEqual(1); // line 2 is 15 s long
    const doc = (await variantDoc(pid, r.variantId))!;
    expect(doc.audio[0]!.clips.map((c) => c.startSec)).toEqual(segs.map((s) => s.startSec));
    expect((doc.tracks.find((t) => t.id === "captions")!.layers[0]!.props!.lines as { text: string }[])[0]!.text).toBe("សួស្តី និងស្វាគមន៍");
    expect(doc.tracks[0]!.layers.every((l) => l.volume === 0)).toBe(true);
  }, 120_000);
});
