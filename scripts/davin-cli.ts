/**
 * Run Davin's tools without the Anthropic API: an operator (here, Claude Code acting as Davin)
 * writes the tool calls; this script runs each one through the same zod check and canUseTool guard
 * the real loop uses, and prints the results. Chat/plan/delivery messages land in the project chat.
 *
 *   npx tsx scripts/davin-cli.ts new "<title>" [L1|L2|L3]        → creates a project for the test user
 *   npx tsx scripts/davin-cli.ts run <projectId> <calls.json>     → calls = [{ "name": "...", "input": {...} }, ...]
 *   npx tsx scripts/davin-cli.ts approve <projectId>              → only when the user approved the plan
 *
 * The web dev server must be stopped first: the local PGlite database allows one process at a time.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
process.env.KVAOS_STORAGE_DIR ??= resolve("storage");
process.env.KVAOS_REPO_ROOT ??= resolve(".");

const { getDb, tables, eq, newId } = await import("@kvaos/db");
const { TOOLS, canUseTool, approvePlan, currentPlan, latestComposition } = await import("@kvaos/agent");
const { renderDoc, renderStills } = await import("@kvaos/worker");
import type { RenderHooks, ToolCtx } from "@kvaos/agent";
import type { CompositionDoc } from "@kvaos/shared";

const STORAGE = process.env.KVAOS_STORAGE_DIR!;
const projDir = (pid: string) => join(STORAGE, "projects", pid);
const outDir = resolve(process.env.DAVIN_OUT ?? join(STORAGE, "davin-cli"));

const render: RenderHooks = {
  stills: async (pid, seconds) => {
    const c = await latestComposition(pid);
    if (!c) throw new Error("No composition yet");
    const dir = join(outDir, "stills", newId("stl"));
    const files = await renderStills({ doc: c.doc as CompositionDoc, timesSec: seconds, outDir: dir, storageDir: STORAGE, assetsDir: join(projDir(pid), "assets"), projectDir: projDir(pid), scale: 0.5 });
    return files.map((f) => readFileSync(f));
  },
  final: async (pid, tier) => {
    const c = await latestComposition(pid);
    if (!c) return { ok: false, error: "No composition yet" };
    const db = await getDb();
    const id = newId("rnd");
    await db.insert(tables.renders).values({ id, projectId: pid, compositionVersion: c.version, tier, status: "rendering", stage: "rendering" });
    try {
      let last = -10;
      const r = await renderDoc({
        doc: c.doc as CompositionDoc,
        tier,
        outFile: join(projDir(pid), "renders", `${id}.mp4`),
        storageDir: STORAGE,
        assetsDir: join(projDir(pid), "assets"),
        projectDir: projDir(pid),
        onProgress: (p) => {
          const pct = Math.floor(p.progress * 100);
          if (pct >= last + 10) {
            last = pct;
            process.stderr.write(`  ${p.stage} ${pct}%\n`);
          }
        },
      });
      await db.update(tables.renders).set({ status: "done", stage: "done", progress: 1, outputPath: `${id}.mp4`, probe: { ...r.probe, loudness: r.loudness }, seconds: r.seconds, finishedAt: new Date() }).where(eq(tables.renders.id, id));
      return { ok: true, renderId: id, probe: { ...r.probe, loudness: r.loudness } };
    } catch (e) {
      await db.update(tables.renders).set({ status: "failed", stage: "failed", error: String(e).slice(0, 4000), finishedAt: new Date() }).where(eq(tables.renders.id, id));
      return { ok: false, renderId: id, error: (e as Error).message };
    }
  },
};

const ctxFor = async (pid: string, runId: string): Promise<ToolCtx> => {
  const db = await getDb();
  const [p] = await db.select().from(tables.projects).where(eq(tables.projects.id, pid));
  if (!p) throw new Error(`No project ${pid}`);
  return {
    projectId: pid,
    runId,
    workspaceId: p.workspaceId,
    autonomy: (p.autonomy ?? "L2") as ToolCtx["autonomy"],
    budgetCredits: p.budgetCredits ?? 0,
    render,
    specialist: async () => "(no specialist model in operator mode: the operator writes this step itself)",
    emit: async (kind, body) => {
      await db.insert(tables.chatMessages).values({ id: newId("msg"), projectId: pid, runId, role: "assistant", kind, body });
    },
  };
};

const [cmd, a1, a2] = process.argv.slice(2);
const db = await getDb();

if (cmd === "new") {
  const [u] = await db.select().from(tables.users).where(eq(tables.users.email, "tester@kvaos.test"));
  if (!u) throw new Error("Sign up tester@kvaos.test in the app first");
  const [m] = await db.select().from(tables.workspaceMembers).where(eq(tables.workspaceMembers.userId, u.id));
  const id = newId("prj");
  await db.insert(tables.projects).values({ id, workspaceId: m.workspaceId, title: a1 ?? "Davin", autonomy: a2 ?? "L2" });
  console.log(JSON.stringify({ projectId: id }));
} else if (cmd === "asset") {
  // asset <projectId> <localFile> <kind: audio|video|image>  → copies into the project like an upload
  const pid = a1!;
  const file = a2!;
  const kind = process.argv[6] ?? "audio";
  const { copyFileSync, statSync } = await import("node:fs");
  const { basename } = await import("node:path");
  const name = basename(file).replace(/[^A-Za-z0-9._-]/g, "_");
  mkdirSync(join(projDir(pid), "assets", "davin"), { recursive: true });
  copyFileSync(file, join(projDir(pid), "assets", "davin", name));
  const mime = { audio: "audio/wav", video: "video/mp4", image: "image/png" }[kind] ?? "application/octet-stream";
  await db.insert(tables.assets).values({ id: newId("ast"), projectId: pid, kind, path: `davin/${name}`, originalName: name, mime, sizeBytes: statSync(file).size, meta: {} });
  console.log(JSON.stringify({ asset: `asset:davin/${name}` }));
} else if (cmd === "approve") {
  const plan = await currentPlan(a1!);
  if (!plan) throw new Error("No plan");
  await approvePlan(a1!, plan.id);
  console.log(JSON.stringify({ approved: plan.id }));
} else if (cmd === "run") {
  const pid = a1!;
  const calls = JSON.parse(readFileSync(a2!, "utf8")) as Array<{ name: string; input: unknown; say?: string }>;
  const runId = newId("run");
  await db.insert(tables.agentRuns).values({ id: runId, projectId: pid, status: "running", prompt: "operator mode", transcript: [] });
  const ctx = await ctxFor(pid, runId);
  const counters = { finalRenders: 0 };
  mkdirSync(outDir, { recursive: true });
  for (const c of calls) {
    const t = TOOLS.find((x) => x.name === c.name);
    if (!t) {
      console.log(JSON.stringify({ tool: c.name, ok: false, error: "unknown tool" }));
      continue;
    }
    const parsed = t.input.safeParse(c.input);
    if (!parsed.success) {
      console.log(JSON.stringify({ tool: c.name, ok: false, error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }));
      continue;
    }
    const g = await canUseTool(t, parsed.data, ctx, counters);
    if (!g.allow) {
      console.log(JSON.stringify({ tool: c.name, ok: false, blocked: g.reason }));
      continue;
    }
    // Only say something once the call is allowed, so the chat never claims work that was blocked.
    if (c.say) await ctx.emit("text", { text: c.say });
    await ctx.emit("status", { text: t.status_km });
    if (t.name === "render_final") counters.finalRenders++;
    try {
      const out = await t.run(parsed.data, ctx);
      const images = (out.images ?? []).map((b, i) => {
        const f = join(outDir, `${c.name}_${Date.now()}_${i}.png`);
        writeFileSync(f, b);
        return f;
      });
      console.log(JSON.stringify({ tool: c.name, ...out.result, images: images.length ? images : undefined }));
    } catch (e) {
      console.log(JSON.stringify({ tool: c.name, ok: false, error: (e as Error).message }));
    }
  }
  await db.update(tables.agentRuns).set({ status: "idle" }).where(eq(tables.agentRuns.id, runId));
} else {
  console.log("Usage: new <title> [L1|L2|L3] | run <projectId> <calls.json> | approve <projectId>");
}
process.exit(0);
