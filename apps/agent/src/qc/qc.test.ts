import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { beforeAll, describe, expect, it } from "vitest";

const TMP = mkdtempSync(join(tmpdir(), "kvaos-qc-"));
process.env.KVAOS_STORAGE_DIR = TMP;
const { getDb, tables, eq, ledger } = await import("@kvaos/db");
const { createMockAdapter, loadRegistry, route } = await import("@kvaos/adapters");
const { makeDemoComposition } = await import("@kvaos/shared");
const { generate } = await import("../gen/service");
const { placeAsset } = await import("../gen/timeline");
const { createEntity } = await import("../gen/entities");
const { saveComposition, latestComposition } = await import("../project");
const { qcAndFix, qcReports } = await import("./index");
const { saveMemory, recall, recordModelOutcome, skillBoosts, embed, cosine } = await import("../memory");

const png = () => {
  const p = new PNG({ width: 64, height: 64 });
  for (let i = 0; i < 64 * 64; i++) p.data.set([90, 160, 60, 255], i * 4);
  return PNG.sync.write(p);
};
const MP4 = join(TMP, "clip.mp4");
const reg = loadRegistry();
const mock = createMockAdapter("hf-gradio");
const kindOf = (url: string) => reg.find((m) => url.startsWith(`mock://${m.id}/`))?.kind;
const deps = { adapter: () => mock, fetchOutput: async (url: string) => (kindOf(url) === "video" ? readFileSync(MP4) : png()), pollMs: 1 };

let n = 0;
const newProject = async () => {
  const db = await getDb();
  const ws = `ws_q${++n}`;
  const pid = `prj_q${n}`;
  await db.insert(tables.workspaces).values({ id: ws, name: "t", dailyCapCredits: 500 });
  await db.insert(tables.projects).values({ id: pid, workspaceId: ws, title: "t", budgetCredits: 0 });
  await ledger.grant(db, ws, 1000, "test");
  const doc = makeDemoComposition({ id: pid, title: "t" });
  await saveComposition(pid, { ...doc, tracks: [], audio: [], width: 1080, height: 1920, durationSec: 8 }, "test");
  return { ws, pid };
};

beforeAll(async () => {
  await getDb("memory://");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x576:r=16:d=4", "-pix_fmt", "yuv420p", MP4]);
});

describe("QC auto-fix loop", () => {
  it("finds a planted broken hand, regenerates that clip, adds the missing CTA, then passes (≤ 2 loops)", async () => {
    const { ws, pid } = await newProject();
    const gen = (prompt: string, seed: number) =>
      generate({ workspaceId: ws, projectId: pid, agent: "video_gen", request: { kind: "video", mode: "t2v", prompt, aspect: "9:16", durationSec: 4, seed }, approval: { kind: "user", credits: 200 } }, deps);
    const a = await gen("farmer holding compost in both hands", 1);
    const b = await gen("green rice field at sunrise", 2);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    const pa = await placeAsset(pid, { src: `asset:${a.asset.path}`, kind: "video", durationSec: 4, atSec: 0, name: "Hands" });
    await placeAsset(pid, { src: `asset:${b.asset.path}`, kind: "video", durationSec: 4, atSec: 4, name: "Field" });
    const doc0 = (await latestComposition(pid))!.doc as { tracks: { layers: { id: string; type: string }[] }[] };
    // Hook text at 0.2 s so only the planted defect and the CTA are left to fix.
    await saveComposition(pid, { ...(doc0 as object), tracks: [...(doc0 as { tracks: never[] }).tracks, { id: "t", name: "Text", layers: [{ id: "hook", name: "Hook", type: "text", startSec: 0.2, durationSec: 2.5, box: { x: 100, y: 300, width: 880, height: 200 }, props: { text: "ជីធម្មជាតិ ដីល្អ" } }] }] } as never, "test");

    let visionCalls = 0;
    const regenerated: string[] = [];
    const report = await qcAndFix(
      pid,
      { workspaceId: ws, rules: ["hook_3s", "cta", "length", "faces_hands", "khmer_text", "safe_margins"], targetDurationSec: 8 },
      {
        // The detector sees a malformed hand at 1.5 s on the first pass only (the regenerated clip is fine).
        vision: async () => (visionCalls++ === 0 ? [{ atSec: 1.5, kind: "bad_hands", confidence: 0.93 }] : []),
        regenerate: async (projectId, f) => {
          if (f.fix?.kind !== "regenerate") return null;
          const r = await gen("farmer holding compost in both hands, five fingers each hand", 99);
          if (!r.ok) return null;
          regenerated.push(f.fix.layerId);
          return { src: `asset:${r.asset.path}`, modelId: r.model.id };
        },
      },
    );
    expect(regenerated).toEqual([pa.layerId]);
    expect(report.fixed.map((f) => f.rule).sort()).toEqual(["cta", "faces_hands"]);
    expect(report.loops).toBe(1);
    expect(report.passed).toBe(true);
    const latest = await latestComposition(pid);
    const layers = (latest!.doc as { tracks: { layers: { id: string; src?: string; type: string }[] }[] }).tracks.flatMap((t) => t.layers);
    expect(layers.find((l) => l.id === pa.layerId)!.src).not.toBe(`asset:${a.asset.path}`);
    expect(layers.some((l) => l.id === "qc_cta_text")).toBe(true);
    const [row] = await (await getDb()).select().from(tables.compositions).where(eq(tables.compositions.version, latest!.version));
    expect(row!.createdBy).toBe("qc_reviewer");
    expect(row!.summary).toMatch(/^QC auto-fix: /);
    expect((await qcReports(pid))[0]!.passed).toBe(true);
    // Skill memory: the model that made the bad clip was marked down once.
    const skill = await recall({ workspaceId: ws, kinds: ["model_score"], scopes: ["skill"] });
    expect(skill.find((m) => m.key === `model:${a.model.id}`)).toBeTruthy();
  });

  it("stops after 2 fix rounds and reports a blocker it cannot fix (missing consent)", async () => {
    const { ws, pid } = await newProject();
    const e = await createEntity({ workspaceId: ws, type: "character", name: "Sokha", personBased: true });
    const r = await generate({ workspaceId: ws, projectId: pid, agent: "image_gen", request: { kind: "image", mode: "t2i", prompt: "portrait", aspect: "9:16" }, approval: { kind: "user", credits: 50 }, provenance: { entities: [e.id] } }, deps);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    await placeAsset(pid, { src: `asset:${r.asset.path}`, kind: "image", durationSec: 8, atSec: 0 });
    let calls = 0;
    const report = await qcAndFix(pid, { workspaceId: ws, rules: ["consent", "faces_hands"] }, { vision: async () => (calls++, [{ atSec: 1, kind: "face_artifact", confidence: 0.9 }]), regenerate: async () => ({ src: `asset:${r.asset.path}` }) });
    expect(report.loops).toBe(2);
    expect(report.passed).toBe(false);
    expect(report.findings[0]).toMatchObject({ rule: "consent", severity: "blocker" });
    expect(calls).toBe(3); // first check + one re-check per round
  });
});

describe("memory", () => {
  it("embeds Khmer without spaces so related memories rank first", () => {
    const a = embed("រចនាប័ទ្មអក្សររត់ ពណ៌លឿង ធំ");
    expect(cosine(a, embed("អក្សររត់ពណ៌លឿង"))).toBeGreaterThan(cosine(a, embed("សំឡេងស្រី VoxCPM")));
  });

  it("keeps workspace, project and skill scopes apart and recalls by meaning", async () => {
    const { ws, pid } = await newProject();
    const other = await newProject();
    await saveMemory({ workspaceId: ws, scope: "workspace", kind: "voice", key: "voice.default", value: "VoxCPM2 Khmer female, calm" });
    await saveMemory({ workspaceId: ws, scope: "workspace", kind: "caption_style", key: "caption_style", value: "Bold yellow Khmer captions, 2 lines, bottom third" });
    await saveMemory({ workspaceId: ws, scope: "project", projectId: pid, kind: "decision", key: "hook", value: "Open with the before/after soil shot" });
    await saveMemory({ workspaceId: ws, scope: "workspace", key: "caption_style", value: "Bold yellow Khmer captions, 2 lines, safe area" }); // update, not a duplicate
    const top = await recall({ workspaceId: ws, projectId: other.pid, query: "caption style for the new video" });
    expect(top[0]!.key).toBe("caption_style");
    expect(top.some((m) => m.key === "hook")).toBe(false); // another project's decision is not recalled
    expect((await recall({ workspaceId: ws, projectId: pid })).filter((m) => m.key === "caption_style")).toHaveLength(1);
    await expect(saveMemory({ workspaceId: ws, key: "hf", value: "hf_abcdefghijklmnop" })).rejects.toThrow(/secret/);
  });

  it("skill memory moves the router's choice after enough outcomes", async () => {
    const { ws } = await newProject();
    const models = loadRegistry();
    const req = { kind: "image" as const, mode: "t2i", aspect: "1:1", preference: "best" as const };
    const first = route(models, req).candidates[0]!.model.id;
    for (let i = 0; i < 6; i++) await recordModelOutcome(ws, first, false);
    const boosts = await skillBoosts(ws);
    expect(boosts[first]).toBeLessThan(0);
    expect(route(models, { ...req, boosts }).candidates[0]!.model.id).not.toBe(first);
  });
});
