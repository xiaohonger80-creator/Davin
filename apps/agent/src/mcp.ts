import { and, desc, eq, getDb, ledger, tables } from "@kvaos/db";
import { applyOps, RENDER_TIERS, validateComposition, type CompositionDoc, type RenderTierId } from "@kvaos/shared";
import { latestComposition, saveComposition } from "./project";
import { currentPlan } from "./tools";
import { buildDelivery, listDeliveries, signPath, type DeliveryFile } from "./delivery/package";
import { mcpAuthor } from "./lessons";
import { formatBytes, formatDuration, renderPlan } from "./delivery/estimate";

/**
 * Davin as an MCP server (Streamable HTTP, JSON responses, stateless). Tools: create_video, edit_video, status,
 * export (clients show them as davin.* / mcp__davin__*). Every call is scoped to the API key's workspace, and paid
 * generation goes through Davin's own budget guard. Publishing is not exposed: posts need a person's approval in the app.
 */

export const MCP_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
export const MCP_SERVER_INFO = { name: "davin", title: "Davin — AI video studio for Khmer", version: "0.6.0" };

export type McpRender = { id: string; projectId: string; tier: string; status: string; stage: string | null; progress: number; etaSec?: number | null; error: string | null; outputPath: string | null; probe: unknown; seconds: number | null };
export type McpBackend = {
  baseUrl: string;
  createProject: (workspaceId: string, title: string, aspect: "16:9" | "9:16" | "1:1") => Promise<string>;
  davinReady: () => boolean;
  askDavin: (projectId: string, text: string) => Promise<void>;
  davinStatus: (projectId: string) => Promise<{ running: boolean; status: string | null }>;
  enqueueRender: (projectId: string, tier: RenderTierId, options: { prores?: boolean }) => Promise<string>;
  getRender: (renderId: string) => Promise<McpRender | null>;
  sleep?: (ms: number) => Promise<void>;
};
/** client: MCP clientInfo.name when known (else the name this key sent in its last initialize). */
export type McpAuth = { workspaceId: string; keyId: string; client?: string };

/** Which agent is calling (Claude, ChatGPT, Gemini…): recorded on every version it writes, so Davin can learn from it. */
const authorFor = async (auth: McpAuth) => {
  if (auth.client) return mcpAuthor(auth.client);
  const [k] = await (await getDb()).select({ c: tables.apiKeys.lastClient }).from(tables.apiKeys).where(eq(tables.apiKeys.id, auth.keyId)).catch(() => []);
  return mcpAuthor(k?.c);
};

type JsonRpc = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: Record<string, unknown> };
type ToolDef = { name: string; title: string; description: string; inputSchema: Record<string, unknown>; annotations?: Record<string, boolean> };

const TIER_IDS = Object.keys(RENDER_TIERS) as RenderTierId[];

export const MCP_TOOLS: ToolDef[] = [
  {
    name: "create_video",
    title: "Create a video",
    description:
      "Create a new video project. Either give `brief` (Davin plans and makes it; paid generation follows the workspace budget and plan approval) or give a full `composition` (Composition JSON) to create it directly. Returns projectId and the Studio URL.",
    inputSchema: {
      type: "object",
      properties: {
        brief: { type: "string", description: "What the video should be (any language; Khmer is fine)." },
        title: { type: "string" },
        aspect: { type: "string", enum: ["16:9", "9:16", "1:1"] },
        composition: { type: "object", description: "Optional Composition JSON (width, height, fps, durationSec, tracks, audio)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "edit_video",
    title: "Edit a video",
    description: "Change an existing project: `ops` (edit operations such as move/trim/set_text/delete, applied exactly as one undoable version) or `instruction` (plain words for Davin).",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        instruction: { type: "string" },
        ops: { type: "array", items: { type: "object" }, description: "Edit operations, e.g. {op:\"set_text\", itemId, text}." },
        summary: { type: "string" },
      },
      required: ["projectId"],
      additionalProperties: false,
    },
  },
  {
    name: "status",
    title: "Project status",
    description: "Where a project stands: composition (version, length, size), Davin's run and plan, renders with progress/ETA, delivery packages with download links, and today's budget.",
    inputSchema: { type: "object", properties: { projectId: { type: "string" } }, required: ["projectId"], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "export",
    title: "Export a video",
    description:
      "Render the latest version (tier draft | social | hd_pro | uhd | uhd_hfr; prores only for uhd_hfr) and optionally wait for it (waitSec ≤ 600). With package: true a finished render gets a delivery package (video, SRT/VTT, cover, project.zip, checksums) with signed download links. Returns the time/size estimate first.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        tier: { type: "string", enum: TIER_IDS },
        prores: { type: "boolean" },
        waitSec: { type: "integer", minimum: 0, maximum: 600 },
        package: { type: "boolean" },
        renderId: { type: "string", description: "Package or check an existing render instead of starting a new one." },
      },
      required: ["projectId"],
      additionalProperties: false,
    },
  },
];

class McpError extends Error {}
const str = (v: unknown, name: string, max = 8000) => {
  if (typeof v !== "string" || !v.trim()) throw new McpError(`${name} is required.`);
  return v.slice(0, max);
};

const ownProject = async (auth: McpAuth, projectId: unknown) => {
  const id = str(projectId, "projectId", 80);
  const [p] = await (await getDb()).select().from(tables.projects).where(and(eq(tables.projects.id, id), eq(tables.projects.workspaceId, auth.workspaceId)));
  if (!p) throw new McpError("Project not found in this workspace.");
  return p;
};

const SIZES = { "16:9": [1920, 1080], "9:16": [1080, 1920], "1:1": [1080, 1080] } as const;

const links = (base: string, d: { id: string; files: unknown }) =>
  (d.files as DeliveryFile[]).map((f) => {
    const path = `/api/d/${d.id}/${encodeURIComponent(f.name)}`;
    return { name: f.name, kind: f.kind, bytes: f.bytes, sha256: f.sha256, url: `${base}${path}?${signPath(path)}` };
  });

const renderView = (r: McpRender) => ({ renderId: r.id, tier: r.tier, status: r.status, stage: r.stage, progress: Math.round(r.progress * 100) / 100, etaSec: r.etaSec ?? null, seconds: r.seconds, error: r.error, probe: r.status === "done" ? r.probe : undefined });

const callTool = async (name: string, a: Record<string, unknown>, auth: McpAuth, be: McpBackend) => {
  const db = await getDb();
  if (name === "create_video") {
    const aspect = (["16:9", "9:16", "1:1"].includes(String(a.aspect)) ? a.aspect : "16:9") as "16:9" | "9:16" | "1:1";
    const title = typeof a.title === "string" && a.title.trim() ? a.title.slice(0, 120) : typeof a.brief === "string" ? a.brief.slice(0, 60) : "MCP video";
    if (a.composition === undefined && (typeof a.brief !== "string" || !a.brief.trim())) throw new McpError("Give a brief or a composition.");
    let checked: CompositionDoc | undefined;
    if (a.composition !== undefined) {
      const v = validateComposition({ ...(a.composition as object), id: "pending", title });
      if (!v.ok) throw new McpError(`Composition is not valid:\n${v.errors.slice(0, 20).join("\n")}`);
      checked = v.doc;
    }
    if (!checked && !be.davinReady()) throw new McpError("Davin's model is not configured on this server, so a brief cannot be made into a video here. Pass a full `composition` instead.");
    const projectId = await be.createProject(auth.workspaceId, title, aspect);
    if (checked) {
      const { version } = await saveComposition(projectId, { ...checked, id: projectId, title }, await authorFor(auth), "Created via MCP");
      return { projectId, mode: "composition", version, studio: `${be.baseUrl}/app/p/${projectId}`, next: "Call export to render it." };
    }
    const [w, h] = SIZES[aspect];
    await be.askDavin(projectId, `${a.brief}\n\n(Requested through MCP. Aspect ${aspect}, ${w}×${h}.)`);
    return { projectId, mode: "davin", studio: `${be.baseUrl}/app/p/${projectId}`, next: "Davin is planning. Poll status; when the plan needs approval, the workspace owner approves it in the Studio (or it auto-approves on L3 within budget)." };
  }

  if (name === "edit_video") {
    const p = await ownProject(auth, a.projectId);
    if (Array.isArray(a.ops) && a.ops.length) {
      const cur = await latestComposition(p.id);
      if (!cur) throw new McpError("The project has no composition yet.");
      const { doc, diff } = applyOps(cur.doc, a.ops, typeof a.summary === "string" ? a.summary : undefined);
      const v = validateComposition(doc);
      if (!v.ok) throw new McpError(`The edit makes the composition invalid:\n${v.errors.slice(0, 20).join("\n")}`);
      const { version } = await saveComposition(p.id, v.doc, await authorFor(auth), diff.summary, diff);
      return { projectId: p.id, version, summary: diff.summary, changes: diff.changes.length };
    }
    if (typeof a.instruction === "string" && a.instruction.trim()) {
      if (!be.davinReady()) throw new McpError("Davin's model is not configured on this server; send `ops` instead.");
      await be.askDavin(p.id, a.instruction.slice(0, 8000));
      return { projectId: p.id, mode: "davin", next: "Davin is working on it. Poll status." };
    }
    throw new McpError("Give ops or an instruction.");
  }

  if (name === "status") {
    const p = await ownProject(auth, a.projectId);
    const cur = await latestComposition(p.id);
    const plan = await currentPlan(p.id);
    const renders = await db.select().from(tables.renders).where(eq(tables.renders.projectId, p.id)).orderBy(desc(tables.renders.createdAt)).limit(5);
    const [ws] = await db.select().from(tables.workspaces).where(eq(tables.workspaces.id, auth.workspaceId));
    return {
      projectId: p.id,
      title: p.title,
      studio: `${be.baseUrl}/app/p/${p.id}`,
      composition: cur ? { version: cur.version, durationSec: cur.doc.durationSec, size: `${cur.doc.width}×${cur.doc.height}`, fps: cur.doc.fps, layers: cur.doc.tracks.reduce((s, t) => s + t.layers.length, 0) } : null,
      davin: await be.davinStatus(p.id),
      plan: plan ? { id: plan.id, status: plan.status } : null,
      renders: renders.map((r) => renderView(r as McpRender)),
      deliveries: (await listDeliveries(p.id)).slice(0, 3).map((d) => ({ deliveryId: d.id, renderId: d.renderId, files: links(be.baseUrl, d) })),
      budget: { balanceCredits: await ledger.balance(db, auth.workspaceId), todayCommittedCredits: await ledger.committed(db, { workspaceId: auth.workspaceId, since: ledger.startOfDay() }), dailyCapCredits: ws?.dailyCapCredits ?? 500 },
    };
  }

  if (name === "export") {
    const p = await ownProject(auth, a.projectId);
    const sleep = be.sleep ?? ((ms: number) => new Promise((ok) => setTimeout(ok, ms)));
    let renderId = typeof a.renderId === "string" ? a.renderId : undefined;
    let estimate: Record<string, unknown> | undefined;
    if (renderId) {
      const r = await be.getRender(renderId);
      if (!r || r.projectId !== p.id) throw new McpError("Render not found in this project.");
    } else {
      const tier = (TIER_IDS.includes(a.tier as RenderTierId) ? a.tier : "social") as RenderTierId;
      const cur = await latestComposition(p.id);
      if (!cur) throw new McpError("The project has no composition yet.");
      const plan = await renderPlan(cur.doc, tier, { prores: a.prores === true });
      estimate = { tier, size: `${plan.width}×${plan.height}`, fps: plan.fps, codec: plan.codec, time: `${formatDuration(plan.rangeSeconds[0])}–${formatDuration(plan.rangeSeconds[1])}`, storage: formatBytes(plan.storageBytes) };
      renderId = await be.enqueueRender(p.id, tier, { prores: a.prores === true });
    }
    const until = Date.now() + Math.min(600, Math.max(0, Number(a.waitSec ?? 0))) * 1000;
    let r = await be.getRender(renderId);
    while (r && r.status !== "done" && r.status !== "failed" && Date.now() < until) {
      await sleep(1000);
      r = await be.getRender(renderId);
    }
    if (!r) throw new McpError("The render disappeared.");
    const out: Record<string, unknown> = { projectId: p.id, estimate, render: renderView(r) };
    if (r.status === "done") {
      out.download = `${be.baseUrl}/api/renders/${r.id}/file?download`;
      if (a.package === true) {
        const d = await buildDelivery(p.id, r.id);
        out.package = { deliveryId: d.id, files: links(be.baseUrl, d), linksValidHours: 24 };
      }
    } else if (r.status !== "failed") out.next = "Still rendering: call status (or export with renderId and waitSec) later.";
    return out;
  }
  throw new McpError(`Unknown tool: ${name}`);
};

/** One JSON-RPC message → response (null for notifications). */
export const handleMcpMessage = async (msg: JsonRpc, auth: McpAuth, be: McpBackend) => {
  const reply = (result: unknown) => ({ jsonrpc: "2.0" as const, id: msg.id ?? null, result });
  const error = (code: number, message: string) => ({ jsonrpc: "2.0" as const, id: msg.id ?? null, error: { code, message } });
  if (msg?.jsonrpc !== "2.0" || typeof msg.method !== "string") return error(-32600, "Invalid request");
  const isNotification = msg.id === undefined || msg.id === null;
  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      const ci = msg.params?.clientInfo as { name?: unknown } | undefined;
      if (typeof ci?.name === "string" && ci.name.trim()) {
        await (await getDb()).update(tables.apiKeys).set({ lastClient: ci.name.trim().slice(0, 60) }).where(eq(tables.apiKeys.id, auth.keyId)).catch(() => {});
      }
      return reply({
        protocolVersion: MCP_PROTOCOL_VERSIONS.includes(asked) ? asked : MCP_PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: MCP_SERVER_INFO,
        instructions: "Davin makes and edits videos in the Davin workspace of this API key. Typical flow: create_video → status (until the plan is approved and the edit is ready) → export with package: true. Publishing to social media is not available here; it needs the owner's approval in the app.",
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: MCP_TOOLS });
    case "tools/call": {
      const name = String(msg.params?.name ?? "").replace(/^davin[._]/, "");
      try {
        const out = await callTool(name, (msg.params?.arguments as Record<string, unknown>) ?? {}, auth, be);
        return reply({ content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent: out, isError: false });
      } catch (e) {
        // Tool failures are results the model can read, not protocol errors.
        return reply({ content: [{ type: "text", text: (e as Error).message }], isError: true });
      }
    }
    default:
      if (isNotification) return null; // notifications/initialized, notifications/cancelled …
      return error(-32601, `Method not found: ${msg.method}`);
  }
};
