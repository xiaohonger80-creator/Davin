import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const TMP = mkdtempSync(join(tmpdir(), "kvaos-lessons-"));
process.env.KVAOS_STORAGE_DIR = TMP;
const { getDb, tables, eq, newId } = await import("@kvaos/db");
const { makeDemoComposition } = await import("@kvaos/shared");
const { saveComposition, latestComposition } = await import("./project");
const { handleMcpMessage } = await import("./mcp");
const L = await import("./lessons");
const { setFlag, resetFlag } = await import("./platform/flags");

const rpc = (method: string, params?: Record<string, unknown>) => ({ jsonrpc: "2.0" as const, id: 1, method, params });
const be = {
  baseUrl: "http://test.local",
  davinReady: () => false,
  createProject: async (workspaceId: string, title: string) => {
    const id = newId("prj");
    await (await getDb()).insert(tables.projects).values({ id, workspaceId, title });
    await saveComposition(id, { ...makeDemoComposition({ id, title }), tracks: [], audio: [] }, "seed");
    return id;
  },
  askDavin: async () => {},
  davinStatus: async () => ({ running: false, status: "idle" }),
  enqueueRender: async () => "",
  getRender: async () => null,
};

const finishRender = async (projectId: string, tier = "social") => {
  const id = newId("rnd");
  const cur = await latestComposition(projectId);
  await (await getDb()).insert(tables.renders).values({ id, projectId, compositionVersion: cur!.version, tier, status: "done", outputPath: `${id}.mp4` });
  return id;
};

beforeAll(async () => {
  const db = await getDb("memory://");
  for (const ws of ["ws_a", "ws_b"]) await db.insert(tables.workspaces).values({ id: ws, name: ws });
  await db.insert(tables.apiKeys).values({ id: "key_a", workspaceId: "ws_a", name: "agent", prefix: "kvaos_x", hash: "h_a" });
});

describe("who built it", () => {
  it("maps MCP client names to families people know", () => {
    expect(L.agentFamily("claude-ai")).toBe("claude");
    expect(L.agentFamily("openai-mcp")).toBe("chatgpt");
    expect(L.agentFamily("gemini-cli-mcp-client")).toBe("gemini");
    expect(L.agentFamily("groq-agent")).toBe("groq");
    expect(L.agentFamily("cursor-vscode")).toBe("cursor");
    expect(L.agentFamily("my-bot")).toBe("agent");
    expect(L.mcpAuthor("claude-ai")).toBe("mcp:claude:claude-ai");
    expect(L.authorOf("mcp:gemini:gemini-cli")).toEqual({ source: "gemini", client: "gemini-cli" });
    expect(L.authorOf("qc_reviewer").source).toBe("davin");
    expect(L.authorOf("seed").source).toBe("template");
    expect(L.authorOf("test").source).toBeNull();
  });
});

describe("what is kept", () => {
  const doc = makeDemoComposition({ id: "d", title: "ហាងកាហ្វេ" });
  it("describes the structure", () => {
    const s = L.describeStructure(doc);
    expect(s.aspect).toBe("16:9");
    expect(s.durationSec).toBe(doc.durationSec);
    expect(s.captions.count).toBeGreaterThan(0);
    expect(s.components.length).toBeGreaterThan(0);
    expect(L.describeLesson(s)).toMatch(/16:9/);
  });
  it("the skeleton keeps no text, title or media — only timing, layout, motion and colours", () => {
    const sk = JSON.stringify(L.skeleton(doc));
    expect(sk).not.toContain("សួស្តី"); // the demo's Khmer title
    expect(sk).not.toContain("ហាងកាហ្វេ");
    expect(sk).toContain("⟨text:");
    expect(sk).not.toMatch(/"src":"(?!⟨)/); // every media source is a placeholder
    expect(sk).toMatch(/#[0-9A-Fa-f]{6}|rgba?\(/); // colours stay
  });
  it("scores outcomes", () => {
    expect(L.scoreOf({ tier: "draft" })).toBe(1);
    expect(L.scoreOf({ tier: "hd_pro", qc: "passed", delivered: true, approvals: 1 })).toBe(8);
    expect(L.scoreOf({ tier: "social", qc: "failed", changes: 1 })).toBe(0);
  });
});

describe("learning from an outside agent over MCP", () => {
  let projectId = "";
  it("records the agent, learns when the render finishes, and scores client approval", async () => {
    const auth = { workspaceId: "ws_a", keyId: "key_a" };
    // The agent (here: Claude) introduces itself, then builds a video with edit ops.
    await handleMcpMessage(rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-ai", version: "1" } }), auth, be);
    const doc = makeDemoComposition({ id: "x", title: "Coffee promo" });
    const created = (await handleMcpMessage(rpc("tools/call", { name: "create_video", arguments: { title: "Coffee promo", composition: { ...doc, width: 1080, height: 1920 } } }), auth, be)) as { result: { structuredContent: { projectId: string } } };
    projectId = created.result.structuredContent.projectId;
    expect((await (await getDb()).select().from(tables.compositions).where(eq(tables.compositions.projectId, projectId))).map((r) => r.createdBy)).toContain("mcp:claude:claude-ai");

    const r = await L.learnFromRender(await finishRender(projectId));
    expect(r).toEqual({ source: "claude", score: 2 });
    const [lesson] = await (await getDb()).select().from(tables.lessons).where(eq(tables.lessons.projectId, projectId));
    expect(lesson!.client).toBe("claude-ai");
    expect(lesson!.aspect).toBe("9:16");
    expect(lesson!.shared).toBe(false);

    expect(await L.bumpLesson(projectId, { decision: "approve" })).toBe(5);
    expect(await L.bumpLesson(projectId, { delivered: true })).toBe(6);
    // A second, better render keeps the outcomes and raises the tier.
    expect((await L.learnFromRender(await finishRender(projectId, "hd_pro")))!.score).toBe(7);
  });

  it("Davin in the same workspace recalls it (with topic); the prompt names the agent", async () => {
    const own = await L.recallLessons({ workspaceId: "ws_a", query: "coffee shop promo for TikTok", aspect: "9:16" });
    expect(own[0]).toMatchObject({ own: true, source: "claude", aspect: "9:16" });
    expect(own[0]!.topic).toContain("Coffee promo");
    const ctx = await L.lessonsContext("ws_a", "other_project", "coffee");
    expect(ctx).toContain("outside AI agent (claude)");
    // The current project itself is not offered as a lesson for itself.
    expect(await L.recallLessons({ workspaceId: "ws_a", excludeProjectId: projectId })).toHaveLength(0);
  });

  it("other workspaces see nothing until the owner opts in, then structure only", async () => {
    expect(await L.recallLessons({ workspaceId: "ws_b" })).toHaveLength(0);
    const id = (await L.recallLessons({ workspaceId: "ws_a" }))[0]!.id;
    expect(await L.openLesson("ws_b", id)).toBeNull();

    await L.setShareLessons("ws_a", true);
    const seen = await L.recallLessons({ workspaceId: "ws_b" });
    expect(seen[0]).toMatchObject({ own: false, source: "claude" });
    expect(seen[0]!.topic).toBeUndefined();
    expect(seen[0]!.client).toBeUndefined();
    const opened = await L.openLesson("ws_b", id);
    expect(opened).not.toBeNull();
    expect(JSON.stringify(opened)).not.toContain("Coffee promo");

    await L.hideLesson(id, true); // admin
    expect(await L.recallLessons({ workspaceId: "ws_b" })).toHaveLength(0);
    await L.hideLesson(id, false);
  });

  it("the learning switch turns recall and recording off", async () => {
    await setFlag("learning", false);
    expect(await L.recallLessons({ workspaceId: "ws_a" })).toHaveLength(0);
    expect(await L.learnFromRender(await finishRender(projectId))).toBeNull();
    await resetFlag("learning");
    expect((await L.recallLessons({ workspaceId: "ws_a" })).length).toBe(1);
  });

  it("an untouched template teaches nothing; Davin's own work is credited to Davin", async () => {
    const t = await be.createProject("ws_a", "Template only");
    expect(await L.learnFromRender(await finishRender(t))).toBeNull();
    const cur = await latestComposition(t);
    await saveComposition(t, { ...(cur!.doc as import("@kvaos/shared").CompositionDoc), durationSec: 9 }, "davin", "Davin wrote the composition");
    expect((await L.learnFromRender(await finishRender(t)))!.source).toBe("davin");
  });
});
