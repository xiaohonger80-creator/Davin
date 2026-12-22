import "server-only";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  approvePlan,
  builtinDavinModel,
  claudeModel,
  claudeSpecialist,
  hasClaudeCredentials,
  isRunning,
  davinBusy,
  latestRun,
  runDavin,
  sendUserMessage,
  type RenderHooks,
  type RunDeps,
} from "@kvaos/agent";
import { newId } from "@kvaos/db";
import { rehearsalEnabled, rehearsalModel } from "@kvaos/agent";
import type { CompositionDoc } from "@kvaos/shared";
import { latestComposition } from "./projects";
import { enqueueRender, getRender } from "./renders";
import { projectAssetsDir, projectDir, projectJobsDir, REPO_ROOT, STORAGE_DIR, WORKER_CLI } from "./paths";

/** Davin's render hooks for the web app: stills and finals both run in worker child processes. */
const render: RenderHooks = {
  stills: async (projectId, seconds) => {
    const c = await latestComposition(projectId);
    if (!c) throw new Error("No composition yet");
    const id = newId("stl");
    const outDir = join(projectDir(projectId), "stills", id);
    mkdirSync(projectJobsDir(projectId), { recursive: true });
    const jobFile = join(projectJobsDir(projectId), `${id}.json`);
    writeFileSync(jobFile, JSON.stringify({ doc: c.doc, timesSec: seconds, outDir, assetsDir: projectAssetsDir(projectId), projectDir: projectDir(projectId), scale: 0.5 }));
    const stdout: string = await new Promise((ok, fail) =>
      execFile(process.execPath, ["--import", "tsx", WORKER_CLI, "--stills", jobFile], { cwd: REPO_ROOT, env: { ...process.env, KVAOS_STORAGE_DIR: STORAGE_DIR }, maxBuffer: 20e6, timeout: 300_000 }, (err, out) => {
        const lines = String(out).trim().split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
        const done = lines.find((l) => l.type === "done");
        if (done) return ok(JSON.stringify(done.result));
        fail(new Error(lines.find((l) => l.type === "error")?.message ?? err?.message ?? "still render failed"));
      }),
    );
    return (JSON.parse(stdout).files as string[]).map((f) => readFileSync(f));
  },
  final: async (projectId, tier, options) => {
    const c = await latestComposition(projectId);
    if (!c) return { ok: false, error: "No composition yet" };
    const renderId = await enqueueRender(projectId, c.doc as CompositionDoc, c.version, tier, { prores: options?.prores });
    for (;;) {
      await new Promise((ok) => setTimeout(ok, 1500));
      const r = await getRender(renderId);
      if (!r) return { ok: false, error: "render disappeared" };
      if (r.status === "done") return { ok: true, renderId, probe: r.probe, meta: r.meta, seconds: r.seconds ?? undefined };
      if (r.status === "failed") return { ok: false, renderId, error: r.error ?? "failed" };
    }
  },
};

render.loudness = async (projectId) => {
  const c = await latestComposition(projectId);
  if (!c) return null;
  const { measureMixLoudness } = await import("./media");
  const l = await measureMixLoudness(projectId, c.doc as CompositionDoc);
  return { integratedLufs: l.integratedLufs, truePeakDb: l.truePeakDb };
};

export type DavinMode = "rehearsal" | "claude" | "builtin";

/**
 * Davin engine selection:
 * - "rehearsal": test servers only (KVAOS_DAVIN_REHEARSAL=1)
 * - "claude":    Claude Opus 5.5 when ANTHROPIC_API_KEY / auth token / profile is set
 * - "builtin":   built-in local Davin AI ($0, always ready, no external API key required)
 */
export const davinMode = (): DavinMode =>
  rehearsalEnabled() ? "rehearsal" : hasClaudeCredentials() ? "claude" : "builtin";

let cached: { mode: DavinMode; deps: RunDeps } | null = null;
const deps = (): RunDeps => {
  const mode = davinMode();
  if (cached?.mode === mode) return cached.deps;
  const d: RunDeps =
    mode === "rehearsal"
      ? { model: rehearsalModel(), specialist: async (agent: string) => `(rehearsal ${agent}) skipped`, render, maxSteps: 120 }
      : mode === "claude"
        ? { model: claudeModel(), specialist: claudeSpecialist(), render, maxSteps: 120 }
        : { model: builtinDavinModel(), specialist: async (agent: string, task: string) => `(builtin ${agent}) ${task.slice(0, 200)}`, render, maxSteps: 120 };
  cached = { mode, deps: d };
  return d;
};

export const davinReady = () => true;

/** Starts (or continues) Davin in the background; the UI follows along through chat messages. */
const kick = (projectId: string) => {
  void runDavin(projectId, deps()).catch((e) => console.error("[davin]", e));
};

export const askDavin = async (
  projectId: string,
  text: string,
  display?: { text?: string; attachments?: Array<{ id: string; kind: string; name: string; docType?: string; pages?: number; durationSec?: number; charCount?: number }>; targetDurationMin?: number },
) => {
  if (isRunning(projectId)) throw new Error("Davin is still working on this project. Wait until the current step finishes.");
  if (davinBusy()) throw new Error("Davin is busy with many projects right now. Try again in a minute. / Davin កំពុងរវល់ សូមព្យាយាមម្ដងទៀតក្នុងមួយនាទី។");
  await sendUserMessage(projectId, text, deps(), display);
  kick(projectId);
};

export const approveAndContinue = async (projectId: string, planId: string) => {
  await approvePlan(projectId, planId);
  // Without a key the plan is still approved (an operator can continue with scripts/davin-cli.ts).
  if (davinReady()) kick(projectId);
};

export const davinStatus = async (projectId: string) => {
  const run = await latestRun(projectId);
  return { ready: davinReady(), mode: davinMode(), running: isRunning(projectId), status: run?.status ?? null, cost: run?.cost ?? 0 };
};

/** After a server restart, runs left in "running" state are continued from their last checkpoint. */
const g = globalThis as unknown as { __kvaosDavinResumed?: Set<string> };
export const resumeIfInterrupted = async (projectId: string) => {
  const seen = (g.__kvaosDavinResumed ??= new Set());
  if (seen.has(projectId) || !davinReady() || isRunning(projectId)) return;
  seen.add(projectId);
  const run = await latestRun(projectId);
  if (run?.status === "running") kick(projectId);
};
