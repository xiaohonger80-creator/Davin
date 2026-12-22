import { z } from "zod";
import { createApiKey, listApiKeys, revokeApiKey } from "@kvaos/agent";
import { checkApiAccess } from "@kvaos/shared";
import { guardWorkspace } from "@/lib/server/guard";

export const dynamic = "force-dynamic";

/** Workspace API keys (MCP). A new key is returned once and never again. */
export async function GET() {
  const g = await guardWorkspace("settings");
  if (g.error) return g.error;
  const user = g.user;
  return Response.json({ keys: await listApiKeys(user.workspaceId) });
}

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: z.string().trim().min(1).max(60) }),
  z.object({ action: z.literal("revoke"), id: z.string().min(1) }),
]);

export async function POST(req: Request) {
  const g = await guardWorkspace("settings");
  if (g.error) return g.error;
  const user = g.user;
  if (!user.verified) return Response.json({ error: "Verify your email first / សូមបញ្ជាក់អ៊ីមែលជាមុនសិន" }, { status: 403 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  if (p.data.action === "create") {
    const api = checkApiAccess(user.plan);
    if (!api.ok) return Response.json({ error: `${api.message.en} / ${api.message.km}`, code: "plan", upgradeTo: api.upgradeTo }, { status: 402 });
  }
  if (p.data.action === "create") return Response.json(await createApiKey(user.workspaceId, p.data.name, user.id), { headers: { "Cache-Control": "no-store" } });
  await revokeApiKey(user.workspaceId, p.data.id);
  return Response.json({ ok: true });
}
