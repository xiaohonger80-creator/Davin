import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

const TMP = mkdtempSync(join(tmpdir(), "kvaos-gen-"));
process.env.KVAOS_STORAGE_DIR = TMP;
const { getDb, tables, eq, ledger } = await import("@kvaos/db");
const { createMockAdapter, loadRegistry } = await import("@kvaos/adapters");
const { makeDemoComposition } = await import("@kvaos/shared");
const { generate, setModelOverride, reconcileJobs, spendDecision } = await import("./service");
const { placeAsset } = await import("./timeline");
const { createEntity, addEntityRef, recordConsent, createVoiceClone, checkEntityConsent, revokeConsent } = await import("./entities");
const { createStoryboard, generateStoryboard, estimateStoryboard, listShots, generateShot, pickVariant } = await import("./storyboard");
const { assetsDir, saveComposition, latestComposition } = await import("../project");

/* ---------------- fake media + mock provider ---------------- */

const png = (w = 64, h = 64, rgb = [200, 120, 40]) => {
  const p = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) p.data.set([...rgb, 255], i * 4);
  return PNG.sync.write(p);
};
const MP4 = join(TMP, "clip.mp4");
const WAV4 = join(TMP, "consent.wav");
const WAV1 = join(TMP, "short.wav");
const reg = loadRegistry();
const kindOf = (url: string) => reg.find((m) => url.startsWith(`mock://${m.id}/`))?.kind;

const mock = createMockAdapter("hf-gradio");
const deps = {
  adapter: () => mock,
  fetchOutput: async (url: string) => (kindOf(url) === "video" ? readFileSync(MP4) : png()),
  pollMs: 1,
};

let n = 0;
const newProject = async (opts: { budget?: number; dailyCap?: number; grant?: number } = {}) => {
  const db = await getDb();
  const ws = `ws_g${++n}`;
  const pid = `prj_g${n}`;
  await db.insert(tables.workspaces).values({ id: ws, name: "t", dailyCapCredits: opts.dailyCap ?? 500 });
  await db.insert(tables.projects).values({ id: pid, workspaceId: ws, title: "t", budgetCredits: opts.budget ?? 0 });
  await ledger.grant(db, ws, opts.grant ?? 1000, "test");
  await saveComposition(pid, makeDemoComposition({ id: pid, title: "t" }), "test");
  return { ws, pid };
};
const addPhoto = async (pid: string) => {
  mkdirSync(join(assetsDir(pid), "uploads"), { recursive: true });
  writeFileSync(join(assetsDir(pid), "uploads", "photo.png"), png(96, 160));
  return "asset:uploads/photo.png";
};
const jobsOf = async (pid: string) => (await getDb()).select().from(tables.genJobs).where(eq(tables.genJobs.projectId, pid));
const ledgerSum = async (ws: string) => (await ledger.entries(await getDb(), ws, 1000)).reduce((s, r) => s + r.amount, 0);

beforeAll(async () => {
  await getDb("memory://");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x576:r=16:d=5", "-pix_fmt", "yuv420p", MP4]);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=300:d=4", WAV4]);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=300:d=1", WAV1]);
});
beforeEach(async () => {
  mock.reset();
  await setModelOverride("wan22-i2v", null);
  await setModelOverride("flux-kontext", null);
});

/* ---------------- tests ---------------- */

describe("generation", () => {
  it('"Animate this photo with a crash zoom, 5 s, 9:16": picks a model, estimates, generates, places it on the timeline', async () => {
    const { ws, pid } = await newProject();
    const image = await addPhoto(pid);
    const request = { kind: "video" as const, mode: "i2v", prompt: "the farmer smiles", image, durationSec: 5, aspect: "9:16" };
    const r = await generate({ workspaceId: ws, projectId: pid, agent: "user", request, cameraPreset: "crash_zoom_in", approval: { kind: "user", credits: 15 } }, deps);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.model.id).toBe("wan22-i2v");
    expect(r.prompt).toContain("crash-zooms toward the subject");
    expect(r.costCredits).toBe(15);
    expect(r.asset.kind).toBe("video");
    expect(r.asset.durationSec).toBeCloseTo(5, 0);
    // Provenance on the asset
    const [a] = await (await getDb()).select().from(tables.assets).where(eq(tables.assets.id, r.asset.id));
    expect(a!.provenance).toMatchObject({ model: "wan22-i2v", prompt: r.prompt, userPrompt: "the farmer smiles", costCredits: 15, cameraPreset: "crash_zoom_in", jobId: r.jobId });
    // Ledger: hold → release + capture, balance = sum
    expect(await ledger.balance(await getDb(), ws)).toBe(985);
    expect(await ledgerSum(ws)).toBe(985);
    // Placed on the timeline
    const placed = await placeAsset(pid, { src: `asset:${r.asset.path}`, kind: "video", durationSec: r.asset.durationSec!, atSec: 0, name: "Crash zoom" });
    const doc = (await latestComposition(pid))!.doc;
    expect(doc.tracks.flatMap((t) => t.layers).find((l) => l.id === placed.layerId)?.src).toBe(`asset:${r.asset.path}`);
  });

  it("a forced-down model re-routes to the fallback, with no double charge", async () => {
    const { ws, pid } = await newProject();
    const image = await addPhoto(pid);
    await setModelOverride("wan22-i2v", { status: "down" });
    const r = await generate({ workspaceId: ws, projectId: pid, agent: "user", request: { kind: "video", mode: "i2v", prompt: "p", image, durationSec: 4, aspect: "16:9" }, approval: { kind: "user", credits: 50 } }, deps);
    expect(r.ok && r.model.id).toBe("wan21-i2v");
    expect(mock.calls.map((c) => c.modelId)).toEqual(["wan21-i2v"]);
    expect(await ledger.balance(await getDb(), ws)).toBe(1000 - 8);
  });

  it("a model that fails after submit releases its hold; the fallback is charged once; a retry never resubmits", async () => {
    const { ws, pid } = await newProject();
    const image = await addPhoto(pid);
    mock.behave("wan22-i2v", { fail: "provider", pendingPolls: 2 });
    const input = { workspaceId: ws, projectId: pid, agent: "davin", request: { kind: "video" as const, mode: "i2v", prompt: "p", image, durationSec: 3, aspect: "16:9" }, approval: { kind: "user" as const, credits: 20 } };
    const r = await generate(input, deps);
    expect(r.ok && r.model.id).toBe("wan21-i2v");
    expect(r.attempts.map((a) => `${a.modelId}:${a.outcome}`)).toEqual(["wan22-i2v:failed", "wan21-i2v:succeeded"]);
    const jobs = await jobsOf(pid);
    expect(jobs.map((j) => j.status).sort()).toEqual(["failed", "succeeded"]);
    const failed = jobs.find((j) => j.status === "failed")!;
    const rows = await ledger.entries(await getDb(), ws, 100);
    expect(rows.filter((x) => x.jobId === failed.id).map((x) => x.kind).sort()).toEqual(["hold", "release"]);
    expect(rows.filter((x) => x.kind === "capture")).toHaveLength(1);
    expect(await ledger.balance(await getDb(), ws)).toBe(1000 - 6);
    expect(await ledgerSum(ws)).toBe(await ledger.balance(await getDb(), ws));
    // Same request again: same job, same asset, no new provider call, no new charge.
    const again = await generate(input, deps);
    expect(again.ok && r.ok && again.asset.id === r.asset.id).toBe(true);
    expect(mock.calls).toHaveLength(2);
    expect(await ledger.balance(await getDb(), ws)).toBe(1000 - 6);
  });

  it("a safety block moves to the next model; an input error stops", async () => {
    const { ws, pid } = await newProject();
    mock.behave("flux-dev", { fail: "safety" });
    const r = await generate({ workspaceId: ws, projectId: pid, agent: "user", request: { kind: "image", mode: "t2i", prompt: "p" }, preference: "best", approval: { kind: "user", credits: 5 } }, deps);
    expect(r.ok && r.model.id).toBe("flux-schnell");
    mock.reset();
    mock.behave("flux-dev", { fail: "input" });
    const r2 = await generate({ workspaceId: ws, projectId: pid, agent: "user", request: { kind: "image", mode: "t2i", prompt: "q" }, preference: "best", approval: { kind: "user", credits: 5 } }, deps);
    expect(r2.ok).toBe(false);
    expect(mock.calls).toHaveLength(1);
  });

  it("stuck jobs are settled only after their status confirms a failure", async () => {
    const { ws, pid } = await newProject();
    const db = await getDb();
    const old = new Date(Date.now() - 60 * 60_000);
    await db.insert(tables.genJobs).values({ id: "job_stuck", workspaceId: ws, projectId: pid, modelId: "ltx-video", adapter: "hf-gradio", providerJobId: "gone", idempotencyKey: "k_stuck", status: "running", request: {}, estimateCredits: 6, updatedAt: old, createdAt: old });
    await ledger.hold(db, { workspaceId: ws, jobId: "job_stuck", amount: 6 });
    expect(await ledger.balance(db, ws)).toBe(994);
    const r = await reconcileJobs({ adapter: () => mock });
    expect(r.released).toBeGreaterThanOrEqual(1);
    expect(await ledger.balance(db, ws)).toBe(1000);
    const [j] = await db.select().from(tables.genJobs).where(eq(tables.genJobs.id, "job_stuck"));
    expect(j!.status).toBe("failed");
  });
});

describe("budget guard", () => {
  it("Davin cannot spend without an approved plan, nor above the approved budget: no job is submitted", async () => {
    const { ws, pid } = await newProject({ budget: 9 });
    const image = await addPhoto(pid);
    const db = await getDb();
    const req = { workspaceId: ws, projectId: pid, agent: "davin", request: { kind: "video" as const, mode: "i2v", prompt: "p", image, durationSec: 5, aspect: "16:9" }, approval: { kind: "plan" as const } };
    const noPlan = await generate(req, deps);
    expect(noPlan).toMatchObject({ ok: false, code: "no_plan" });
    await db.insert(tables.plans).values({ id: "pln_g1", projectId: pid, plan: { totalEstimateCredits: 9 }, status: "approved", approvedAt: new Date() });
    const over = await generate(req, deps);
    expect(over).toMatchObject({ ok: false, code: "over_plan_budget" });
    expect(!over.ok && over.estimate).toBeGreaterThan(9);
    expect(await jobsOf(pid)).toHaveLength(0);
    expect(mock.calls).toHaveLength(0);
    expect(await ledger.balance(db, ws)).toBe(1000);
    // A cheaper request inside the budget goes through.
    const ok = await generate({ ...req, request: { kind: "image" as const, mode: "t2i", prompt: "p" } }, deps);
    expect(ok.ok).toBe(true);
  });

  it("the workspace daily cap and the balance are enforced", async () => {
    const { ws, pid } = await newProject({ dailyCap: 10 });
    const d = await spendDecision({ workspaceId: ws, projectId: pid, estimate: 15, approval: { kind: "user", credits: 15 } });
    expect(d).toMatchObject({ allow: false, code: "over_daily_cap" });
    const poor = await newProject({ grant: 3 });
    expect(await spendDecision({ workspaceId: poor.ws, projectId: poor.pid, estimate: 6, approval: { kind: "user", credits: 6 } })).toMatchObject({ allow: false, code: "insufficient_balance" });
  });
});

describe("entities and consent", () => {
  it("a voice clone without a consent record is refused with a clear explanation", async () => {
    const { ws } = await newProject();
    const v = await createEntity({ workspaceId: ws, type: "voice", name: "Sokha's voice" });
    expect(v.personBased).toBe(true);
    await addEntityRef({ entityId: v.id, workspaceId: ws, buf: readFileSync(WAV4), view: "voice" });
    const refused = await createVoiceClone(v.id, ws);
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.reason).toMatch(/consent record is required.*recording/i);
    expect(await checkEntityConsent(v.id, ws)).toMatchObject({ ok: false, consentId: null });
    await expect(recordConsent({ workspaceId: ws, entityId: v.id, subjectName: "Sokha", recording: readFileSync(WAV4), statementAccepted: false })).rejects.toThrow(/Tick the consent statement/);
    await expect(recordConsent({ workspaceId: ws, entityId: v.id, subjectName: "Sokha", recording: readFileSync(WAV1), statementAccepted: true })).rejects.toThrow(/at least 3 seconds/);
    const c = await recordConsent({ workspaceId: ws, entityId: v.id, subjectName: "Sokha", recording: readFileSync(WAV4), statementAccepted: true });
    expect(await checkEntityConsent(v.id, ws)).toEqual({ ok: true, consentId: c.id, personBased: true });
    expect((await createVoiceClone(v.id, ws)).ok).toBe(true);
    await revokeConsent(c.id, ws);
    expect((await createVoiceClone(v.id, ws)).ok).toBe(false);
  });

  it("a real-person character cannot be used in a shot without consent", async () => {
    const { ws, pid } = await newProject();
    const ch = await createEntity({ workspaceId: ws, type: "character", name: "Real farmer", personBased: true });
    await createStoryboard(pid, [{ prompt: "farmer in field", entityIds: [ch.id] }]);
    const [shot] = await listShots(pid);
    const r = await generateShot(shot!.id, { workspaceId: ws, approval: { kind: "user", credits: 100 }, deps, faceCheck: false });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/consent/i);
    expect(mock.calls).toHaveLength(0);
  });
});

describe("storyboard", () => {
  it("6 shots with one character: key frames use the character reference, run in parallel, and fill the rough cut", async () => {
    const { ws, pid } = await newProject();
    const ch = await createEntity({ workspaceId: ws, type: "character", name: "Dara", description: "young Cambodian farmer, short black hair", meta: { outfit: "blue krama scarf" } });
    await addEntityRef({ entityId: ch.id, workspaceId: ws, buf: png(128, 128, [10, 20, 30]), view: "front" });
    const shots = Array.from({ length: 6 }, (_, i) => ({ title: `S${i + 1}`, prompt: `Dara in scene ${i + 1}`, durationSec: 3, entityIds: [ch.id], cameraPreset: i % 2 ? "slow_push_in" : "orbit_90_left" }));
    await createStoryboard(pid, shots);
    let doc = (await latestComposition(pid))!.doc;
    expect(doc.tracks.find((t) => t.id === "shots")!.layers.every((l) => l.type === "text")).toBe(true);
    const est = await estimateStoryboard(pid);
    expect(est.shots.every((s) => s.imageModel === "flux-kontext" && s.videoModel)).toBe(true);
    expect(est.total).toBe(est.shots.reduce((a, s) => a + s.credits, 0));
    const pool = { remaining: est.total };
    const out = await generateStoryboard(pid, { workspaceId: ws, approval: { kind: "user", credits: est.total, pool }, deps, faceCheck: false, concurrency: 3 });
    expect(out.shots.every((s) => s.ok)).toBe(true);
    expect(mock.calls.filter((c) => c.modelId === "flux-kontext")).toHaveLength(6);
    expect(mock.calls.filter((c) => c.modelId === "flux-kontext").every((c) => c.req.refImages?.[0]?.endsWith(".png") && c.req.prompt.includes("blue krama scarf"))).toBe(true);
    doc = (await latestComposition(pid))!.doc;
    const layers = doc.tracks.find((t) => t.id === "shots")!.layers;
    expect(layers.map((l) => l.type)).toEqual(Array(6).fill("video"));
    expect(layers.map((l) => l.startSec)).toEqual([0, 3, 6, 9, 12, 15]);
    expect(await ledger.committed(await getDb(), { workspaceId: ws, projectId: pid })).toBe(est.total);
    expect(pool.remaining).toBe(0);
  });

  it("variants ×4 make four key frames; picking one makes it the key frame", async () => {
    const { ws, pid } = await newProject();
    await createStoryboard(pid, [{ prompt: "a bag of compost on a wooden table", stillOnly: true }]);
    const [shot] = await listShots(pid);
    const r = await generateShot(shot!.id, { workspaceId: ws, approval: { kind: "user", credits: 4 }, variants: 4, deps, faceCheck: false });
    expect(r.ok).toBe(true);
    expect(r.shot.variants).toHaveLength(4);
    expect(new Set(mock.calls.map((c) => c.req.seed)).size).toBe(4);
    const picked = await pickVariant(shot!.id, r.shot.variants[2]!);
    expect(picked!.keyframeAssetId).toBe(r.shot.variants[2]);
  });
});
