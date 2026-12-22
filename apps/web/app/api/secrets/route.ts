import { z } from "zod";
import { and, eq, getDb, newId, tables } from "@kvaos/db";
import { audit, encryptSecret, maskSecret } from "@kvaos/agent";
import { guardWorkspace } from "@/lib/server/guard";

export const dynamic = "force-dynamic";

/** Bring-your-own provider keys (envelope-encrypted). Only the last 4 characters ever come back. */
const PROVIDERS = ["huggingface", "anthropic", "kiritts", "elevenlabs", "openai", "replicate", "fal"] as const;

export async function GET() {
  const g = await guardWorkspace("settings");
  if (g.error) return g.error;
  const rows = await (await getDb()).select({ provider: tables.workspaceSecrets.provider, last4: tables.workspaceSecrets.last4, createdAt: tables.workspaceSecrets.createdAt }).from(tables.workspaceSecrets).where(eq(tables.workspaceSecrets.workspaceId, g.user.workspaceId));
  return Response.json({ providers: PROVIDERS, keys: rows }, { headers: { "Cache-Control": "no-store" } });
}

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set"), provider: z.enum(PROVIDERS), key: z.string().trim().min(8).max(400) }),
  z.object({ action: z.literal("remove"), provider: z.enum(PROVIDERS) }),
]);

export async function POST(req: Request) {
  const g = await guardWorkspace("settings");
  if (g.error) return g.error;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  const db = await getDb();
  const ws = g.user.workspaceId;
  if (p.data.action === "set") {
    const row = { ciphertext: encryptSecret(p.data.key), last4: maskSecret(p.data.key), createdBy: g.user.id, createdAt: new Date() };
    await db.insert(tables.workspaceSecrets).values({ id: newId("sec"), workspaceId: ws, provider: p.data.provider, ...row }).onConflictDoUpdate({ target: [tables.workspaceSecrets.workspaceId, tables.workspaceSecrets.provider], set: row });
  } else {
    await db.delete(tables.workspaceSecrets).where(and(eq(tables.workspaceSecrets.workspaceId, ws), eq(tables.workspaceSecrets.provider, p.data.provider)));
  }
  await audit(db, { actorId: g.user.id, actorEmail: g.user.email, action: `secret.${p.data.action}`, targetType: "provider", targetId: p.data.provider, workspaceId: ws });
  return Response.json({ ok: true });
}