import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { desc, eq, getDb, ledger, newId, tables } from "@kvaos/db";
import { checkPlanBudget, type Autonomy } from "@kvaos/shared";
import { costUsd, DAVIN_MODEL, type BetaContentBlock, type BetaContentBlockParam, type BetaMessageParam, type BetaToolResultBlockParam, type BetaToolUnion, type DavinModel } from "./model";
import { canUseTool, currentPlan, TOOLS, toolByName, type RenderHooks, type ToolCtx } from "./tools";
import type { DownloadDeps } from "./research/download";
import { recall } from "./memory";
import { lessonsContext } from "./lessons";
import { withSpan } from "./platform/telemetry";

export const DAVIN_PROMPT_VERSION = "davin@1.0.0";
let promptCache: string | null = null;
/** Reads prompts/davin.md (works from source with tsx, and from the web app's bundle via KVAOS_REPO_ROOT). */
export const davinSystemPrompt = () => {
  if (promptCache) return promptCache;
  const candidates = [
    process.env.KVAOS_REPO_ROOT ? join(/*turbopackIgnore: true*/ process.env.KVAOS_REPO_ROOT, "apps", "agent", "prompts", "davin.md") : "",
    join(dirname(fileURLToPath(import.meta.url)), "..", "prompts", "davin.md"),
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      return (promptCache = readFileSync(/*turbopackIgnore: true*/ c, "utf8"));
    } catch {
      /* try the next location */
    }
  }
  throw new Error("prompts/davin.md not found (set KVAOS_REPO_ROOT)");
};

export type RunDeps = {
  model: DavinModel;
  specialist: ToolCtx["specialist"];
  render: RenderHooks;
  download?: DownloadDeps;
  /** Voice providers (default KiriTTS → Edge). */
  tts?: ToolCtx["tts"];
  /** Generation adapters (tests inject mocks). */
  gen?: ToolCtx["gen"];
  maxSteps?: number;
};

/** The workspace preferences and this project's decisions, as a short system-prompt section (no secrets are ever stored). */
export const memoryContext = async (workspaceId: string, projectId: string) => {
  const rows = await recall({ workspaceId, projectId, kinds: ["pref", "brand", "voice", "caption_style", "pacing", "preset", "decision"], limit: 25, touch: false }).catch(() => []);
  if (!rows.length) return "";
  const lines = rows.map((m) => `- [${m.scope === "project" ? "this project" : "workspace"} · ${m.kind}] ${m.key}: ${m.value.replace(/\s+/g, " ").slice(0, 300)}`);
  return `\n\nREMEMBERED PREFERENCES (from earlier projects; use them without asking, unless the user says otherwise)\n${lines.join("\n")}\n`;
};

export type RunStatus = "running" | "idle" | "waiting_approval" | "failed" | "stopped";

const running = new Set<string>();
export const isRunning = (projectId: string) => running.has(projectId);
/** How many Davin runs this instance does at once (KVAOS_DAVIN_MAX_RUNS, default 20): protects memory and the Claude rate limit. */
export const davinCapacity = () => ({ running: running.size, max: Math.max(1, Number(process.env.KVAOS_DAVIN_MAX_RUNS ?? 20) || 20) });
export const davinBusy = () => { const c = davinCapacity(); return c.running >= c.max; };

const toolDefs = (): BetaToolUnion[] => [
  { type: "web_search_20260318", name: "web_search", max_uses: 30 },
  ...TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.jsonSchema as { type: "object" }, eager_input_streaming: true })),
];

export const chat = async (projectId: string, runId: string | null, role: string, kind: string, body: Record<string, unknown>) => {
  await (await getDb()).insert(tables.chatMessages).values({ id: newId("msg"), projectId, runId, role, kind, body });
};

const saveRun = async (runId: string, patch: Partial<typeof tables.agentRuns.$inferInsert>) => {
  await (await getDb()).update(tables.agentRuns).set({ ...patch, updatedAt: new Date() }).where(eq(tables.agentRuns.id, runId));
};

export const latestRun = async (projectId: string) => {
  const [r] = await (await getDb()).select().from(tables.agentRuns).where(eq(tables.agentRuns.projectId, projectId)).orderBy(desc(tables.agentRuns.createdAt)).limit(1);
  return r ?? null;
};

/** The user writes to Davin: appends to the project's conversation (or starts one) and runs it. */
export const sendUserMessage = async (
  projectId: string,
  text: string,
  _deps: RunDeps,
  display?: { text?: string; attachments?: Array<{ id: string; kind: string; name: string; docType?: string; pages?: number; durationSec?: number; charCount?: number }>; targetDurationMin?: number },
): Promise<string> => {
  const db = await getDb();
  let run = await latestRun(projectId);
  const msg: BetaMessageParam = { role: "user", content: text };
  if (!run) {
    const id = newId("run");
    await db.insert(tables.agentRuns).values({ id, projectId, prompt: text, status: "running", transcript: [msg] });
    run = (await latestRun(projectId))!;
  } else {
    const t = run.transcript as BetaMessageParam[];
    await saveRun(run.id, { transcript: appendUser(t, text), status: "running" });
  }
  await chat(projectId, run.id, "user", "text", {
    text: display?.text ?? text,
    ...(display?.attachments?.length ? { attachments: display.attachments } : {}),
    ...(display?.targetDurationMin ? { targetDurationMin: display.targetDurationMin } : {}),
  });
  return run.id;
};

/** Adds user text, merging into a trailing user turn (e.g. tool results) so roles keep alternating. */
const appendUser = (t: BetaMessageParam[], text: string): BetaMessageParam[] => {
  const last = t[t.length - 1];
  if (last?.role === "user") {
    const content = typeof last.content === "string" ? [{ type: "text" as const, text: last.content }] : [...last.content];
    content.push({ type: "text", text });
    return [...t.slice(0, -1), { role: "user", content }];
  }
  return [...t, { role: "user", content: text }];
};

/** Approval comes only from the user in the app (never from a tool result or document). */
export const approvePlan = async (projectId: string, planId: string) => {
  const db = await getDb();
  const plan = await currentPlan(projectId);
  if (!plan || plan.id !== planId) throw new Error("This is not the current plan");
  if (plan.status !== "proposed") throw new Error(`Plan is ${plan.status}`);
  // Budget guard: a plan estimated above the project budget (or the balance) cannot be approved as is.
  const [project] = await db.select().from(tables.projects).where(eq(tables.projects.id, projectId));
  if (project) {
    const estimate = Number((plan.plan as { totalEstimateCredits?: number }).totalEstimateCredits ?? 0);
    const d = checkPlanBudget({ estimate, projectBudget: project.budgetCredits, balance: await ledger.balance(db, project.workspaceId) });
    if (!d.allow) throw new Error(d.reason);
  }
  await db.update(tables.plans).set({ status: "approved", approvedAt: new Date() }).where(eq(tables.plans.id, planId));
  const run = await latestRun(projectId);
  if (!run) throw new Error("No conversation");
  await saveRun(run.id, { transcript: appendUser(run.transcript as BetaMessageParam[], `[App] The user approved plan ${planId}. Continue with production.`), status: "running" });
  await chat(projectId, run.id, "user", "text", { text: "✅ យល់ព្រមលើផែនការ · Plan approved" });
  return run.id;
};

const summarizeInput = (name: string, input: Record<string, unknown>) => {
  if (name === "download_source") return String(input.url ?? "");
  if (name === "read_source") return `${input.sourceId}${input.find ? ` · “${input.find}”` : ""}`;
  if (name === "verify_claim") return String(input.text ?? "").slice(0, 80);
  if (name === "layer_create") return String(input.name ?? "");
  if (name === "render_final") return String(input.tier ?? "");
  if (name === "render_still") return (input.seconds as number[] | undefined)?.map((s) => `${s}s`).join(", ") ?? "";
  if (name === "delegate") return String(input.agent ?? "");
  return "";
};

/**
 * The Davin loop (master prompt §14.3) as a manual tool loop with a checkpoint after every step.
 * Resuming after a crash continues from the saved transcript: pending tool calls run, then the model.
 */
export const runDavin = async (projectId: string, deps: RunDeps): Promise<RunStatus> => {
  if (running.has(projectId)) return "running";
  running.add(projectId);
  const db = await getDb();
  const run = await latestRun(projectId);
  if (!run) {
    running.delete(projectId);
    throw new Error("No conversation for this project");
  }
  const [project] = await db.select().from(tables.projects).where(eq(tables.projects.id, projectId));
  const transcript = [...(run.transcript as BetaMessageParam[])];
  let cost = run.cost;
  const counters = { finalRenders: 0 };
  let awaitingApproval = false;
  const ctx: ToolCtx = {
    projectId,
    runId: run.id,
    workspaceId: project.workspaceId,
    autonomy: project.autonomy as Autonomy,
    budgetCredits: project.budgetCredits,
    download: deps.download,
    tts: deps.tts,
    gen: deps.gen,
    render: deps.render,
    specialist: deps.specialist,
    emit: (kind, body) => chat(projectId, run.id, "davin", kind, body),
  };
  const checkpoint = (status: RunStatus, error?: string) => saveRun(run.id, { transcript, status, cost, error: error ?? null });

  const executeTools = async (blocks: BetaContentBlock[]) => {
    const results: BetaToolResultBlockParam[] = [];
    for (const b of blocks) {
      if (b.type !== "tool_use") continue;
      const input = (b.input ?? {}) as Record<string, unknown>;
      const t = toolByName(b.name);
      if (!t) {
        results.push({ type: "tool_result", tool_use_id: b.id, is_error: true, content: `Unknown tool ${b.name}` });
        continue;
      }
      await ctx.emit("status", { tool: t.name, text: `${t.status_km} ${summarizeInput(t.name, input)}`.trim() });
      const parsed = t.input.safeParse(input);
      if (!parsed.success) {
        results.push({ type: "tool_result", tool_use_id: b.id, is_error: true, content: JSON.stringify({ INVALID_INPUT: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }) });
        continue;
      }
      const guard = await canUseTool(t, parsed.data, ctx, counters);
      if (!guard.allow) {
        results.push({ type: "tool_result", tool_use_id: b.id, is_error: true, content: JSON.stringify({ ok: false, error: guard.reason, cost: 0, assetIds: [] }) });
        continue;
      }
      if (t.name === "render_final") counters.finalRenders++;
      const out = await withSpan("davin.step", { tool: t.name, runId: run.id, projectId: run.projectId }, () => t.run(parsed.data, ctx)).catch((e: Error) => ({ result: { ok: false, error: e.message, cost: 0, assetIds: [] } }) as Awaited<ReturnType<typeof t.run>>);
      if ("pauseForApproval" in out && out.pauseForApproval) awaitingApproval = true;
      const text = { type: "text" as const, text: JSON.stringify(out.result) };
      const images = ("images" in out ? out.images ?? [] : []).map((png) => ({ type: "image" as const, source: { type: "base64" as const, media_type: "image/png" as const, data: png.toString("base64") } }));
      results.push({ type: "tool_result", tool_use_id: b.id, is_error: !out.result.ok, content: [text, ...images] });
    }
    return results;
  };

  try {
    // Resume: Davin's last turn may have tool calls whose results were never saved (crash or kill).
    // Run them now; if the user has written since, put the results before the user's words.
    const hasCalls = (m?: BetaMessageParam) => m?.role === "assistant" && Array.isArray(m.content) && m.content.some((c) => c.type === "tool_use");
    const hasResults = (m?: BetaMessageParam) => m?.role === "user" && Array.isArray(m.content) && m.content.some((c) => c.type === "tool_result");
    const last = transcript[transcript.length - 1];
    const prev = transcript[transcript.length - 2];
    if (hasCalls(last)) {
      const results = await executeTools(last!.content as BetaContentBlock[]);
      transcript.push({ role: "user", content: results });
      await checkpoint("running");
    } else if (last?.role === "user" && hasCalls(prev) && !hasResults(last)) {
      const results = await executeTools(prev!.content as BetaContentBlock[]);
      const userContent: BetaContentBlockParam[] = typeof last.content === "string" ? [{ type: "text", text: last.content }] : last.content;
      transcript[transcript.length - 1] = { role: "user", content: [...results, ...userContent] };
      await checkpoint("running");
    }
    const maxSteps = deps.maxSteps ?? 80;
    // Remembered preferences (Library → Memory) go into the system prompt, so a new project starts with them.
    // Lessons from finished videos (Davin's, the user's, outside AI agents'), matched to what the user asked for.
    const lastAsk = [...transcript].reverse().find((m) => m.role === "user" && (typeof m.content === "string" || m.content.some((c) => c.type === "text")));
    const askText = !lastAsk ? "" : typeof lastAsk.content === "string" ? lastAsk.content : (lastAsk.content ?? []).map((c) => (c.type === "text" ? c.text : "")).join(" ");
    const system = davinSystemPrompt() + (await memoryContext(project.workspaceId, projectId)) + (await lessonsContext(project.workspaceId, projectId, `${project.title} ${askText}`.slice(0, 2000)));
    let paused = false;
    for (let step = 0; step < maxSteps; step++) {
      if (transcript[transcript.length - 1]?.role !== "user" && !paused) break;
      paused = false;
      const turn = await deps.model.next({ system, tools: toolDefs(), messages: transcript });
      cost += costUsd(turn.model ?? DAVIN_MODEL, turn.usage);
      transcript.push({ role: "assistant", content: turn.content });
      await checkpoint("running");

      for (const b of turn.content) if (b.type === "text" && b.text.trim()) await ctx.emit("text", { text: b.text });

      if (turn.stop_reason === "refusal") {
        await ctx.emit("error", { text: "Davin declined this request." });
        await checkpoint("idle");
        return "idle";
      }
      if (turn.stop_reason === "pause_turn") {
        // A server tool (web search) paused the turn: send the history back as it is and the server continues.
        paused = true;
        continue;
      }
      const calls = turn.content.filter((b) => b.type === "tool_use");
      if (!calls.length) {
        const status: RunStatus = awaitingApproval || (await currentPlan(projectId))?.status === "proposed" ? "waiting_approval" : "idle";
        await checkpoint(status);
        return status;
      }
      if (turn.stop_reason === "max_tokens") throw new Error("A tool input was cut off (max_tokens)");
      const results = await executeTools(turn.content);
      transcript.push({ role: "user", content: results });
      await checkpoint("running");
    }
    await ctx.emit("error", { text: "Davin stopped after the step limit for one turn." });
    await checkpoint("idle");
    return "idle";
  } catch (e) {
    const message = (e as Error).message;
    await ctx.emit("error", { text: message });
    await checkpoint("failed", message);
    return "failed";
  } finally {
    running.delete(projectId);
  }
};
