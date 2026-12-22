import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";

const TMP = mkdtempSync(join(tmpdir(), "kvaos-pkg-"));
process.env.KVAOS_STORAGE_DIR = TMP;
const { getDb, tables } = await import("@kvaos/db");
const { makeDemoComposition, captionCues, toSrt, toVtt } = await import("@kvaos/shared");
const { projectRoot, saveComposition } = await import("../project");
const pkg = await import("./package");

let n = 0;
const projectWithRender = async () => {
  const db = await getDb();
  const ws = `ws_p${++n}`, pid = `prj_p${n}`, rid = `rnd_p${n}`;
  await db.insert(tables.workspaces).values({ id: ws, name: "t" });
  await db.insert(tables.projects).values({ id: pid, workspaceId: ws, title: "ភូមិ Test" });
  const doc = makeDemoComposition({ id: pid, title: "t" });
  doc.durationSec = 2;
  doc.tracks = doc.tracks.map((t) => ({ ...t, layers: t.layers.filter((l) => l.type !== "caption") }));
  doc.tracks.push({ id: "cap", name: "Captions", layers: [{ id: "c1", name: "c", type: "caption", startSec: 0.5, durationSec: 1.5, props: { lines: [{ startSec: 0, endSec: 0.7, text: "សួស្តី" }, { startSec: 0.7, endSec: 1.5, text: "Hello" }] } }] } as never);
  const { version } = await saveComposition(pid, doc, "test");
  const dir = join(projectRoot(pid), "renders");
  mkdirSync(dir, { recursive: true });
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=2", "-pix_fmt", "yuv420p", join(dir, `${rid}.mp4`)]);
  await db.insert(tables.renders).values({ id: rid, projectId: pid, compositionVersion: version, tier: "social", status: "done", outputPath: `${rid}.mp4`, probe: { video: { fps: 30, width: 640, height: 360 }, durationSec: 2 } });
  return { ws, pid, rid };
};

beforeAll(async () => {
  await getDb("memory://");
});

describe("subtitles", () => {
  it("builds SRT and VTT from caption layers at absolute times", () => {
    const doc = makeDemoComposition({ id: "x", title: "t" });
    doc.tracks = [{ id: "c", name: "c", layers: [{ id: "l", name: "l", type: "caption", startSec: 2, durationSec: 3, props: { lines: [{ startSec: 0, endSec: 1.25, text: "ក" }, { startSec: 1, endSec: 9, text: "B" }] } }] }] as never;
    const cues = captionCues(doc);
    expect(cues).toEqual([{ startSec: 2, endSec: 3, text: "ក" }, { startSec: 3, endSec: 5, text: "B" }]);
    expect(toSrt(cues)).toBe("1\n00:00:02,000 --> 00:00:03,000\nក\n\n2\n00:00:03,000 --> 00:00:05,000\nB\n");
    expect(toVtt(cues).startsWith("WEBVTT\n\n00:00:02.000 --> 00:00:03.000\nក\n")).toBe(true);
  });
});

describe("delivery package", () => {
  it("packs video, SRT/VTT, cover, project.zip and checksums that match the files", async () => {
    const { pid, rid } = await projectWithRender();
    const d = await pkg.buildDelivery(pid, rid);
    const names = d.files.map((f) => f.name);
    expect(names).toEqual(["ភូមិ_Test_social.mp4", "ភូមិ_Test.srt", "ភូមិ_Test.vtt", "cover.jpg", "project.zip", "SHA256SUMS"]);
    const dir = pkg.deliveryDir(pid, d.id);
    expect(readFileSync(join(dir, "ភូមិ_Test.srt"), "utf8")).toContain("00:00:00,500 --> 00:00:01,200\nសួស្តី");
    const sums = readFileSync(join(dir, "SHA256SUMS"), "utf8").trim().split("\n");
    expect(sums).toHaveLength(5);
    for (const line of sums) {
      const [hash, name] = line.split("  ");
      expect(await (await import("./prepare")).fileHash(join(dir, name!))).toBe(hash);
    }
    const zip = unzipSync(readFileSync(join(dir, "project.zip")));
    expect(Object.keys(zip).sort()).toEqual(["README.txt", "assets.json", "composition.json"]);
    expect(JSON.parse(strFromU8(zip["composition.json"]!)).durationSec).toBe(2);
    expect((await pkg.deliveryFile(d.id, "cover.jpg"))?.file.kind).toBe("cover");
    expect(await pkg.deliveryFile(d.id, "../secret")).toBeNull();
  }, 60_000);

  it("signed links expire and reject tampering", () => {
    const now = Date.UTC(2026, 11, 22);
    const q = new URLSearchParams(pkg.signPath("/api/d/dlv_1/a.mp4", 60, now));
    expect(pkg.verifySignedPath("/api/d/dlv_1/a.mp4", q.get("exp"), q.get("sig"), now + 30_000)).toBe(true);
    expect(pkg.verifySignedPath("/api/d/dlv_1/a.mp4", q.get("exp"), q.get("sig"), now + 61_000)).toBe(false);
    expect(pkg.verifySignedPath("/api/d/dlv_1/b.mp4", q.get("exp"), q.get("sig"), now)).toBe(false);
    expect(pkg.verifySignedPath("/api/d/dlv_1/a.mp4", String(Number(q.get("exp")) + 999), q.get("sig"), now)).toBe(false);
  });
});

describe("shares and review", () => {
  it("watch pages work only while enabled; review comments land on exact frames", async () => {
    const { pid, rid } = await projectWithRender();
    const w = await pkg.createShare(pid, "watch");
    expect(w.renderId).toBe(rid);
    expect(await pkg.openShare(w.id, "watch")).not.toBeNull();
    expect(await pkg.openShare(w.id, "review")).toBeNull();
    await pkg.setShareEnabled(pid, w.id, false);
    expect(await pkg.openShare(w.id)).toBeNull();
    expect(await pkg.openShare("not-a-token")).toBeNull();

    const r = await pkg.createShare(pid, "review");
    const c = await pkg.addReviewComment(r.id, { name: "Dara", atSec: 1.016, text: "Logo too small" });
    expect(c.frame).toBe(30);
    expect(c.atSec).toBe(1);
    // The page sends the middle of the frame on screen: frame 3 at 30 fps → 3.5/30 s must stay frame 3.
    expect((await pkg.addReviewComment(r.id, { name: "Dara", atSec: 3.5 / 30, text: "x" })).frame).toBe(3);
    expect((await pkg.addReviewComment(r.id, { name: "Dara", atSec: 0.1, text: "x" })).frame).toBe(3);
    await pkg.addReviewDecision(r.id, { decision: "changes", name: "Dara", note: "see comment" });
    const st = await pkg.reviewState(r.id);
    expect(st.comments.at(-1)).toMatchObject({ author: "Dara", frame: 30, text: "Logo too small" });
    expect(st.decisions[0]).toMatchObject({ decision: "changes" });
    // Comments from the review show in the project's own comment list.
    const all = await (await getDb()).select().from(tables.comments);
    expect(all.some((x) => x.projectId === pid && x.shareId === r.id)).toBe(true);
  }, 60_000);
});
