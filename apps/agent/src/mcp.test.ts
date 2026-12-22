import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const TMP = mkdtempSync(join(tmpdir(), "kvaos-mcp-"));
process.env.KVAOS_STORAGE_DIR = TMP;
const { getDb, tables, eq, newId } = await import("@kvaos/db");
const { makeDemoComposition } = await import("@kvaos/shared");
const { projectRoot, saveComposition, latestComposition } = await import("./project");
const { handleMcpMessage } = await import("./mcp");
const { createApiKey, verifyApiKey, revokeApiKey, listApiKeys } = await import("./apikeys");
type Backend = import("./mcp").McpBackend;
type Render = import("./mcp").McpRender;

const renders = new Map<string, Render>();
const asked: string[] = [];
const backend = (ready = false): Backend => ({
  baseUrl: "http://test.local",
  davinReady: () => ready,
  createProject: async (workspaceId, title) => {
    const id = newId("prj");
    await (await getDb()).insert(tables.projects).values({ id, workspaceId, title });
    await saveComposition(id, { ...makeDemoComposition({ id, title }), tracks: [], audio: [] }, "seed");
    return id;
  },
  askDavin: async (projectId, text) => void asked.push(`${projectId}:${text}`),
  davinStatus: async () => ({ running: false, status: "idle" }),
  // A fake render queue: "renders" instantly by writing a small MP4 and a done row.
  enqueueRender: async (projectId, tier) => {
    const id = newId("rnd");
    const dir = join(projectRoot(projectId), "renders");
    mkdirSync(dir, { recursive: true });
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=1", "-pix_fmt", "yuv420p", join(dir, `${id}.mp4`)]);
    const cur = await latestComposition(projectId);
    const r: Render = { id, projectId, tier, status: "done", stage: "done", progress: 1, etaSec: 0, error: null, outputPath: `${id}.mp4`, probe: { durationSec: 1 }, seconds: 2 };
    await (await getDb()).insert(tables.renders).values({ id, projectId, compositionVersion: cur!.version, tier, status: "done", outputPath: r.outputPath, probe: r.probe });
    renders.set(id, r);
    return id;
  },
  getRender: async (id) => renders.get(id) ?? null,
  sleep: async () => {},
});

const rpc = (method: string, params?: Record<string, unknown>, id: number | undefined = 1) => ({ jsonrpc: "2.0" as const, id, method, params });
const call = async (auth: { workspaceId: string; keyId: string }, name: string, args: Record<string, unknown>, be = backend()) => {
  const r = (await handleMcpMessage(rpc("tools/call", { name, arguments: args }), auth, be)) as { result: { isError: boolean; structuredContent?: Record<string, unknown>; content: { text: string }[] } };
  return r.result;
};

let auth: { workspaceId: string; keyId: string };
let other: { workspaceId: string; keyId: string };

beforeAll(async () => {
  const db = await getDb("memory://");
  for (const ws of ["ws_mcp", "ws_other"]) await db.insert(tables.workspaces).values({ id: ws, name: ws });
  auth = { workspaceId: "ws_mcp", keyId: "k1" };
  other = { workspaceId: "ws_other", keyId: "k2" };
});

describe("API keys", () => {
  it("are shown once, stored as a hash, and stop working when revoked", async () => {
    const k = await createApiKey("ws_mcp", "Claude Code");
    expect(k.key).toMatch(/^kvaos_[A-Za-z0-9_-]{32}$/);
    const rows = await (await getDb()).select().from(tables.apiKeys).where(eq(tables.apiKeys.id, k.id));
    expect(rows[0]!.hash).not.toContain(k.key);
    expect(JSON.stringify(await listApiKeys("ws_mcp"))).not.toContain(k.key);
    expect(await verifyApiKey(k.key)).toMatchObject({ workspaceId: "ws_mcp" });
    expect(await verifyApiKey("kvaos_wrongwrongwrongwrongwrong")).toBeNull();
    expect(await verifyApiKey("Bearer x")).toBeNull();
    await revokeApiKey("ws_mcp", k.id);
    expect(await verifyApiKey(k.key)).toBeNull();
  });
});

describe("Davin MCP server", () => {
  it("speaks MCP: initialize, tools/list with the four Davin tools, ping, notifications", async () => {
    const init = (await handleMcpMessage(rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "x" } }), auth, backend())) as { result: { protocolVersion: string; serverInfo: { name: string }; capabilities: object } };
    expect(init.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "davin" }, capabilities: { tools: {} } });
    const old = (await handleMcpMessage(rpc("initialize", { protocolVersion: "1999-01-01" }), auth, backend())) as { result: { protocolVersion: string } };
    expect(old.result.protocolVersion).toBe("2025-06-18");
    const list = (await handleMcpMessage(rpc("tools/list"), auth, backend())) as { result: { tools: { name: string; inputSchema: { type: string } }[] } };
    expect(list.result.tools.map((t) => t.name)).toEqual(["create_video", "edit_video", "status", "export"]);
    expect(list.result.tools.every((t) => t.inputSchema.type === "object")).toBe(true);
    expect(await handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, auth, backend())).toBeNull();
    expect(await handleMcpMessage(rpc("ping"), auth, backend())).toMatchObject({ result: {} });
    expect(await handleMcpMessage(rpc("nope"), auth, backend())).toMatchObject({ error: { code: -32601 } });
  });

  it("creates from a composition, edits with ops, exports with a signed package, and stays in its workspace", async () => {
    const doc = makeDemoComposition({ id: "x", title: "x" });
    const created = await call(auth, "davin.create_video", { title: "MCP test", composition: doc });
    expect(created.isError).toBe(false);
    const projectId = created.structuredContent!.projectId as string;
    expect(created.structuredContent).toMatchObject({ mode: "composition", studio: `http://test.local/app/p/${projectId}` });

    const layer = (await latestComposition(projectId))!.doc.tracks.flatMap((t) => t.layers)[0]!;
    const edited = await call(auth, "edit_video", { projectId, ops: [{ op: "delete", ids: [layer.id] }] });
    expect(edited.isError).toBe(false);
    expect((await latestComposition(projectId))!.doc.tracks.flatMap((t) => t.layers).some((l) => l.id === layer.id)).toBe(false);

    const bad = await call(auth, "edit_video", { projectId, ops: [{ op: "explode" }] });
    expect(bad.isError).toBe(true);

    const ex = await call(auth, "export", { projectId, tier: "social", waitSec: 5, package: true });
    expect(ex.isError ? ex.content[0]!.text : "").toBe("");
    const out = ex.structuredContent as { estimate: { tier: string }; render: { status: string }; package: { files: { name: string; url: string }[] } };
    expect(out.estimate.tier).toBe("social");
    expect(out.render.status).toBe("done");
    expect(out.package.files.map((f) => f.name)).toContain("SHA256SUMS");
    expect(out.package.files[0]!.url).toMatch(/^http:\/\/test\.local\/api\/d\/dlv_\w+\/.+\?exp=\d+&sig=[\w-]+$/);

    const st = await call(auth, "status", { projectId });
    expect(st.structuredContent).toMatchObject({ projectId, renders: [{ status: "done" }], budget: { dailyCapCredits: 500 } });

    // Another workspace's key cannot see or touch it.
    expect((await call(other, "status", { projectId })).content[0]!.text).toMatch(/not found in this workspace/);
    expect((await call(other, "export", { projectId })).isError).toBe(true);
  }, 60_000);

  it("a brief goes to Davin only when Davin's model is configured", async () => {
    const no = await call(auth, "create_video", { brief: "វីដេអូអំពីទន្លេមេគង្គ" }, backend(false));
    expect(no.isError).toBe(true);
    expect(no.content[0]!.text).toMatch(/Pass a full `composition`/);
    const yes = await call(auth, "create_video", { brief: "វីដេអូអំពីទន្លេមេគង្គ", aspect: "9:16" }, backend(true));
    expect(yes.structuredContent).toMatchObject({ mode: "davin" });
    expect(asked.at(-1)).toContain("វីដេអូអំពីទន្លេមេគង្គ");
    expect(asked.at(-1)).toContain("1080×1920");
  });
});
