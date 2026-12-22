import "server-only";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { RENDER_TIERS, applyWatermark, checkRenderLimits, planOf, type CompositionDoc, type RenderTierId } from "@kvaos/shared";
import { captureException, metrics, putFile, s3Config, withSpan } from "@kvaos/agent";
import { db, tables, eq, desc, asc, and, newId } from "./db";
import { projectAssetsDir, projectDir, projectJobsDir, projectRendersDir, REPO_ROOT, STORAGE_DIR, WORKER_CLI } from "./paths";

/**
 * Render queue: each job runs in a child process (apps/worker/src/cli.ts --job); hd_pro / uhd / uhd_hfr jobs render
 * in parallel frame-range chunks inside that worker (apps/worker/src/chunked.ts). Progress (with ETA) comes back as
 * JSON lines on stdout and is streamed to the browser over SSE.
 *
 * Built for many users on one or more instances:
 * - KVAOS_RENDER_CONCURRENCY jobs at once per instance (default 1; one per 2–4 CPU cores is a good start);
 * - fair: workspaces take turns, so one workspace with 5 renders does not block everyone else;
 * - bounded: at most PER_WORKSPACE pending renders per workspace (Free 2, paid 5) and KVAOS_RENDER_QUEUE_MAX overall
 *   (default 200); above that the API answers 429/503 with Retry-After instead of growing a queue no one can finish;
 * - safe with several instances: a job is claimed with an atomic `queued → rendering` update before it runs;
 * - restart-safe: queued renders in the database are picked up again when the process starts.
 */
type Entry = { key: string; ws: string };
type QueueState = { active: Map<string, string>; queue: Entry[]; lastStart: Map<string, number>; recovered?: boolean };
const g = globalThis as unknown as { __kvaosRenderQueue2?: QueueState };
const state: QueueState = (g.__kvaosRenderQueue2 ??= { active: new Map<string, string>(), queue: [] as Entry[], lastStart: new Map<string, number>() });
const CONCURRENCY = () => Math.max(1, Math.min(32, Number(process.env.KVAOS_RENDER_CONCURRENCY ?? 1) || 1));
const QUEUE_MAX = () => Math.max(1, Number(process.env.KVAOS_RENDER_QUEUE_MAX ?? 200) || 200);
export const PENDING_PER_WORKSPACE = { free: 2, paid: 5 } as const;

/** The queue is full (429 for one workspace, 503 for everyone); routes add Retry-After. */
export class QueueFullError extends Error {
  constructor(message: string, readonly scope: "workspace" | "global") {
    super(message);
  }
}

export type RenderOptions = { prores?: boolean; parallel?: number };

/** A plan limit stopped the render; routes answer 402 with the plan to upgrade to. */
export class PlanLimitError extends Error {
  constructor(message: string, readonly code: string, readonly upgradeTo?: string) {
    super(message);
  }
}

export const queueDepth = () => state.queue.length + state.active.size;
export const queueStats = () => ({ queued: state.queue.length, running: state.active.size, concurrency: CONCURRENCY(), max: QUEUE_MAX() });

/**
 * Every render (Studio, Davin, MCP) passes here, so plan limits are enforced in one place on the server:
 * tier and fps allowed by the workspace plan, a suspended workspace renders nothing, and the Free plan adds
 * a visible watermark layer to the composition that is rendered (the saved timeline is not changed).
 */
export const enqueueRender = async (projectId: string, doc: CompositionDoc, version: number, tier: RenderTierId, options: RenderOptions = {}) => {
  if (!RENDER_TIERS[tier]?.available) throw new Error(`Tier "${tier}" is not available.`);
  const d0 = await db();
  const [ws] = await d0
    .select({ plan: tables.workspaces.plan, suspendedAt: tables.workspaces.suspendedAt, workspaceId: tables.workspaces.id })
    .from(tables.projects)
    .innerJoin(tables.workspaces, eq(tables.workspaces.id, tables.projects.workspaceId))
    .where(eq(tables.projects.id, projectId));
  if (ws?.suspendedAt) throw new PlanLimitError("This workspace is suspended.", "suspended");
  const limit = checkRenderLimits(ws?.plan, tier, doc.fps);
  if (!limit.ok) throw new PlanLimitError(`${limit.message.en} / ${limit.message.km}`, limit.code, limit.upgradeTo);
  await recoverQueue();
  if (queueDepth() >= QUEUE_MAX()) throw new QueueFullError("The render queue is full. Try again in a few minutes. / ជួររង់ចាំពេញ សូមព្យាយាមម្ដងទៀតបន្ទាប់ពីប៉ុន្មាននាទី។", "global");
  const cap = (ws?.plan ?? "free") === "free" ? PENDING_PER_WORKSPACE.free : PENDING_PER_WORKSPACE.paid;
  const pending = state.queue.filter((e) => e.ws === ws?.workspaceId).length + [...state.active.values()].filter((w) => w === ws?.workspaceId).length;
  if (pending >= cap) throw new QueueFullError(`You already have ${pending} renders waiting. Wait for one to finish. / អ្នកមានវីដេអូ ${pending} កំពុងរង់ចាំ។`, "workspace");
  const watermark = planOf(ws?.plan).watermark;
  if (watermark) doc = applyWatermark(doc);
  metrics.inc("renders_started_total", { tier });
  const prores = options.prores === true && tier === "uhd_hfr";
  const id = newId("rnd");
  const ext = prores ? "mov" : "mp4";
  await d0.insert(tables.renders).values({ id, projectId, compositionVersion: version, tier, status: "queued", options: { ...options, prores, ext, watermark } });
  mkdirSync(projectJobsDir(projectId), { recursive: true });
  const job = {
    doc,
    tier,
    outFile: join(projectRendersDir(projectId), `${id}.${ext}`),
    prores,
    parallel: options.parallel,
    assetsDir: projectAssetsDir(projectId),
    projectDir: projectDir(projectId),
  };
  writeFileSync(join(projectJobsDir(projectId), `${id}.json`), JSON.stringify(job));
  state.queue.push({ key: `${projectId}/${id}`, ws: ws?.workspaceId ?? projectId });
  void pump();
  return id;
};

/** Admin: drop a queued render (a running one finishes; its worker is not killed mid-encode). */
export const cancelRender = async (id: string) => {
  const i = state.queue.findIndex((q) => q.key.endsWith(`/${id}`));
  if (i < 0) return false;
  state.queue.splice(i, 1);
  await (await db()).update(tables.renders).set({ status: "failed", stage: "cancelled", error: "Cancelled by an admin" }).where(eq(tables.renders.id, id));
  return true;
};

/** Admin: run a failed render again from its saved job file (same composition, tier and options). */
export const retryRender = async (id: string) => {
  const d = await db();
  const [r] = await d.select().from(tables.renders).where(eq(tables.renders.id, id));
  if (!r || r.status !== "failed" || !existsSync(join(projectJobsDir(r.projectId), `${id}.json`))) return false;
  await d.update(tables.renders).set({ status: "queued", stage: null, progress: 0, error: null }).where(eq(tables.renders.id, id));
  state.queue.push({ key: `${r.projectId}/${id}`, ws: await workspaceOf(r.projectId) });
  void pump();
  return true;
};

const workspaceOf = async (projectId: string) =>
  (await (await db()).select({ ws: tables.projects.workspaceId }).from(tables.projects).where(eq(tables.projects.id, projectId)))[0]?.ws ?? projectId;

/**
 * Fair pick (round-robin): among workspaces with nothing running, the one that started a render least recently
 * goes next (never = first), oldest job first within it. So 6 workspaces × 2 renders run as A1 B1 C1 … A2 B2 C2.
 */
let startSeq = 0;
const takeNext = (): Entry | undefined => {
  if (!state.queue.length) return undefined;
  const busy = new Set(state.active.values());
  const free = state.queue.map((e, i) => ({ e, i })).filter(({ e }) => !busy.has(e.ws));
  const pool = free.length ? free : state.queue.map((e, i) => ({ e, i }));
  const pick = pool.reduce((best, c) => ((state.lastStart.get(c.e.ws) ?? -1) < (state.lastStart.get(best.e.ws) ?? -1) ? c : best));
  state.lastStart.set(pick.e.ws, ++startSeq);
  if (state.lastStart.size > 10_000) for (const k of [...state.lastStart.keys()].slice(0, 5_000)) state.lastStart.delete(k);
  return state.queue.splice(pick.i, 1)[0];
};

const pump = async (): Promise<void> => {
  while (state.active.size < CONCURRENCY()) {
    const next = takeNext();
    if (!next) return;
    const [projectId, id] = next.key.split("/") as [string, string];
    // Atomic claim: another instance (or a retry) may already have taken this job.
    const claimed = await (await db())
      .update(tables.renders)
      .set({ status: "rendering", stage: "preparing" })
      .where(and(eq(tables.renders.id, id), eq(tables.renders.status, "queued")))
      .returning({ id: tables.renders.id });
    if (!claimed.length) continue;
    state.active.set(id, next.ws);
    void withSpan("render", { projectId, renderId: id }, () => runJob(projectId, id))
      .catch((e) => captureException(e, { where: "render", projectId, renderId: id }))
      .finally(() => {
        state.active.delete(id);
        void pump();
      });
  }
};

/** After a restart: queued renders in the database go back into this process's queue (once). */
export const recoverQueue = async () => {
  if (state.recovered) return;
  state.recovered = true;
  const d = await db();
  const rows = await d
    .select({ id: tables.renders.id, projectId: tables.renders.projectId, ws: tables.projects.workspaceId })
    .from(tables.renders)
    .innerJoin(tables.projects, eq(tables.projects.id, tables.renders.projectId))
    .where(eq(tables.renders.status, "queued"))
    .orderBy(asc(tables.renders.createdAt));
  for (const r of rows) {
    if (state.queue.some((e) => e.key.endsWith(`/${r.id}`)) || !existsSync(join(projectJobsDir(r.projectId), `${r.id}.json`))) continue;
    state.queue.push({ key: `${r.projectId}/${r.id}`, ws: r.ws });
  }
  void pump();
};

const runJob = async (projectId: string, id: string) => {
  const d = await db();
  const set = (v: Partial<typeof tables.renders.$inferInsert>) => d.update(tables.renders).set(v).where(eq(tables.renders.id, id));
  const child = spawn(process.execPath, ["--import", "tsx", WORKER_CLI, "--job", join(projectJobsDir(projectId), `${id}.json`)], {
    cwd: REPO_ROOT,
    env: { ...process.env, KVAOS_STORAGE_DIR: STORAGE_DIR },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let lastWrite = 0;
  let stderr = "";
  child.stderr.on("data", (b: Buffer) => (stderr = (stderr + b.toString()).slice(-4000)));
  const rl = createInterface({ input: child.stdout });
  let finished = false;
  for await (const line of rl) {
    let msg: { type: string; [k: string]: unknown };
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    if (msg.type === "progress") {
      const now = Date.now();
      if (now - lastWrite > 400 || msg.stage !== "rendering") {
        lastWrite = now;
        await set({ stage: String(msg.stage), progress: Number(msg.progress ?? 0), etaSec: typeof msg.etaSec === "number" ? msg.etaSec : null });
      }
    } else if (msg.type === "done") {
      finished = true;
      const result = msg.result as { outFile: string; probe: Record<string, unknown>; loudness?: unknown; seconds: number; frames?: number; avDriftSec?: number | null; chunks?: unknown[]; encoder?: string };
      await set({
        status: "done",
        stage: "done",
        progress: 1,
        etaSec: 0,
        outputPath: basename(result.outFile),
        probe: { ...result.probe, loudness: result.loudness },
        meta: { frames: result.frames, avDriftSec: result.avDriftSec, chunks: result.chunks, encoder: result.encoder },
        seconds: result.seconds,
        finishedAt: new Date(),
      });
      metrics.inc("renders_done_total", { status: "done" });
      metrics.observe("render_seconds", result.seconds ?? 0, {});
      await uploadToObjectStorage(projectId, id, result.outFile).catch((e) => captureException(e, { where: "render.upload", renderId: id }));
      await onRenderFinished(projectId, id, true).catch(() => {});
      // Davin learns from every finished video (its own, the user's, or an outside agent's over MCP).
      void import("@kvaos/agent").then((a) => a.learnFromRender(id)).catch(() => {});
    } else if (msg.type === "error") {
      finished = true;
      await set({ status: "failed", stage: "failed", error: String(msg.message).slice(0, 4000), finishedAt: new Date() });
      metrics.inc("renders_done_total", { status: "failed" });
      await onRenderFinished(projectId, id, false, String(msg.message)).catch(() => {});
    }
  }
  const code: number = await new Promise((ok) => (child.exitCode !== null ? ok(child.exitCode) : child.on("close", (c) => ok(c ?? 1))));
  if (!finished) {
    await set({ status: "failed", stage: "failed", error: `Worker exited with code ${code}. ${stderr}`.slice(0, 4000), finishedAt: new Date() });
  }
};

export const listRenders = async (projectId: string) =>
  (await db()).select().from(tables.renders).where(eq(tables.renders.projectId, projectId)).orderBy(desc(tables.renders.createdAt)).limit(20);

export const getRender = async (id: string) =>
  (await (await db()).select().from(tables.renders).where(eq(tables.renders.id, id)).limit(1))[0] ?? null;


const onRenderFinished = async (projectId: string, renderId: string, ok: boolean, error?: string) => (await import("./notify")).renderFinished(projectId, renderId, ok, error);

/**
 * Staging/production: finished renders also go to object storage (R2/S3), and downloads use short-lived signed
 * links from there. The local file stays as the worker cache.
 */
const uploadToObjectStorage = async (projectId: string, renderId: string, file: string) => {
  const cfg = s3Config();
  if (!cfg) return;
  const key = `renders/${projectId}/${basename(file)}`;
  await putFile(cfg, key, file, file.endsWith(".mov") ? "video/quicktime" : "video/mp4");
  const d = await db();
  const [r] = await d.select({ meta: tables.renders.meta }).from(tables.renders).where(eq(tables.renders.id, renderId));
  await d.update(tables.renders).set({ meta: { ...((r?.meta as object) ?? {}), s3Key: key } }).where(eq(tables.renders.id, renderId));
};