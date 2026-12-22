import { handleMcpMessage, rateHeaders, rateLimit, verifyApiKey, type McpBackend } from "@kvaos/agent";
import { checkApiAccess } from "@kvaos/shared";
import { eq, getDb, tables } from "@kvaos/db";
import type { CompositionDoc } from "@kvaos/shared";
import { askDavin, davinReady, davinStatus } from "@/lib/server/davin";
import { createProject, latestComposition, saveComposition } from "@/lib/server/projects";
import { enqueueRender, getRender } from "@/lib/server/renders";

export const dynamic = "force-dynamic";
export const maxDuration = 900;

/**
 * Davin MCP server — Streamable HTTP (JSON responses, no session). Authorization: Bearer <workspace API key>.
 *   claude mcp add --transport http davin http://localhost:3000/mcp --header "Authorization: Bearer kvaos_…"
 */

const SIZES = { "16:9": [1920, 1080], "9:16": [1080, 1920], "1:1": [1080, 1080] } as const;

const backend = (baseUrl: string): McpBackend => ({
  baseUrl,
  davinReady,
  createProject: async (workspaceId, title, aspect) => {
    const id = await createProject({ workspaceId, title, withDemo: false });
    if (aspect !== "16:9") {
      const c = await latestComposition(id);
      const [width, height] = SIZES[aspect];
      if (c) await saveComposition(id, { ...(c.doc as CompositionDoc), width, height }, "seed", `Aspect ${aspect}`);
      await (await getDb()).update(tables.projects).set({ aspect }).where(eq(tables.projects.id, id));
    }
    return id;
  },
  askDavin,
  davinStatus: async (projectId) => {
    const s = await davinStatus(projectId);
    return { running: s.running, status: s.status };
  },
  enqueueRender: async (projectId, tier, options) => {
    const c = await latestComposition(projectId);
    if (!c) throw new Error("No composition");
    return enqueueRender(projectId, c.doc as CompositionDoc, c.version, tier, options);
  },
  getRender: async (id) => (await getRender(id)) ?? null,
});

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers });

export async function POST(req: Request) {
  const url = new URL(req.url);
  // DNS-rebinding guard: a browser page from another origin may not call this endpoint.
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== url.host) return json({ error: "Origin not allowed" }, 403);
  const auth = await verifyApiKey(req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim());
  if (!auth) return json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Missing or invalid API key. Create one in Settings → API keys." } }, 401, { "WWW-Authenticate": 'Bearer realm="davin"' });
  // Plan check on every call, so a downgrade takes effect immediately; per-key rate limit.
  const [ws] = await (await getDb()).select({ plan: tables.workspaces.plan, suspendedAt: tables.workspaces.suspendedAt }).from(tables.workspaces).where(eq(tables.workspaces.id, auth.workspaceId));
  const api = checkApiAccess(ws?.plan);
  if (!api.ok || ws?.suspendedAt) return json({ jsonrpc: "2.0", id: null, error: { code: -32002, message: ws?.suspendedAt ? "Workspace suspended" : api.ok ? "" : api.message.en } }, 402);
  const rl = await rateLimit("mcp", auth.keyId);
  if (!rl.ok) return json({ jsonrpc: "2.0", id: null, error: { code: -32003, message: "Rate limit: slow down" } }, 429, rateHeaders(rl));
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  const be = backend(process.env.KVAOS_APP_URL ?? url.origin);
  const messages = Array.isArray(body) ? body : [body];
  const out = (await Promise.all(messages.map((m) => handleMcpMessage(m, auth, be)))).filter((r) => r !== null);
  if (!out.length) return new Response(null, { status: 202 });
  return json(Array.isArray(body) ? out : out[0]);
}

/** No server-initiated stream: every answer comes back on the POST. */
export async function GET() {
  return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
}
export async function DELETE() {
  return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
}
