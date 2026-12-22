/**
 * End-to-end check of the Davin MCP endpoint over real HTTP (JSON-RPC, Streamable HTTP).
 *   node --import tsx scripts/mcp-smoke.ts <base-url> <file-with-api-key>
 * Creates a small video from a composition, exports it with a delivery package, downloads one file through its
 * signed link and checks that a tampered link is refused. The key is read from a file and never printed.
 */
import { readFileSync } from "node:fs";
import { makeDemoComposition } from "@kvaos/shared";

const base = process.argv[2] ?? "http://localhost:3000";
const key = readFileSync(process.argv[3]!, "utf8").trim();
let id = 0;
const post = async (body: unknown, auth = true) => {
  const r = await fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(auth ? { Authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: r.status === 202 ? null : ((await r.json()) as any) };
};
const rpc = (method: string, params?: unknown) => post({ jsonrpc: "2.0", id: ++id, method, params });
const tool = async (name: string, args: unknown) => {
  const r = await rpc("tools/call", { name, arguments: args });
  if (r.body.result?.isError) throw new Error(`${name}: ${r.body.result.content[0].text}`);
  return r.body.result.structuredContent as any;
};
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "✅" : "❌"} ${what}`);
  if (!ok) process.exitCode = 1;
};

check((await post({ jsonrpc: "2.0", id: 0, method: "ping" }, false)).status === 401, "no key → 401");
const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "mcp-smoke", version: "1" } });
check(init.body.result?.serverInfo?.name === "davin", `initialize → ${init.body.result?.serverInfo?.title} (${init.body.result?.protocolVersion})`);
check((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status === 202, "notifications/initialized → 202");
const tools = (await rpc("tools/list")).body.result.tools.map((t: { name: string }) => t.name);
check(tools.join() === "create_video,edit_video,status,export", `tools/list → ${tools.join(", ")}`);

const doc = makeDemoComposition({ id: "x", title: "MCP smoke" });
doc.durationSec = 4;
doc.tracks = doc.tracks.map((t) => ({ ...t, layers: t.layers.filter((l) => !l.src).map((l) => ({ ...l, durationSec: Math.min(l.durationSec, 4 - l.startSec) })).filter((l) => l.durationSec > 0) }));
doc.audio = [];
const created = await tool("create_video", { title: "MCP smoke ខ្មែរ", composition: doc });
check(!!created.projectId, `create_video → ${created.projectId} (${created.mode})`);
const t0 = Date.now();
const ex = await tool("export", { projectId: created.projectId, tier: "draft", waitSec: 300, package: true });
check(ex.render.status === "done", `export draft → ${ex.render.status} in ${Math.round((Date.now() - t0) / 1000)} s (estimate ${ex.estimate.time}, ${ex.estimate.size}, ${ex.estimate.fps} fps)`);
const files: { name: string; url: string; sha256?: string }[] = ex.package?.files ?? [];
check(files.some((f) => f.name === "SHA256SUMS") && files.some((f) => f.name.endsWith(".mp4")), `package → ${files.map((f) => f.name).join(", ")}`);
const cover = files.find((f) => f.name === "cover.jpg")!;
const got = await fetch(cover.url);
check(got.status === 200 && (got.headers.get("content-type") ?? "").includes("image/jpeg"), `signed link → ${got.status} ${got.headers.get("content-type")}`);
check((await fetch(cover.url.replace(/sig=[\w-]{4}/, "sig=AAAA"))).status === 403, "tampered link → 403");
const st = await tool("status", { projectId: created.projectId });
check(st.renders[0]?.status === "done" && st.composition?.version >= 1, `status → v${st.composition.version}, ${st.renders.length} render(s), budget ${st.budget.todayCommittedCredits}/${st.budget.dailyCapCredits}`);
