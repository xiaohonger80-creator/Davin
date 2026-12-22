import { z } from "zod";
import { getDb } from "@kvaos/db";
import { exportAccount, requestDeletion } from "@kvaos/agent";
import { cookies } from "next/headers";
import { getCurrentUser, verifyPassword } from "@/lib/server/auth";
import { db, eq, tables } from "@/lib/server/db";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Data export: a zip of the account, owned/admin workspaces, projects and files. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const zip = await exportAccount(await getDb(), user.id);
  return new Response(new Uint8Array(zip), {
    headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="kvaos-export-${new Date().toISOString().slice(0, 10)}.zip"`, "Cache-Control": "no-store" },
  });
}

const Body = z.object({ action: z.literal("delete"), password: z.string().min(1), confirm: z.literal("DELETE") });

/** Account deletion: password + typed confirmation; signs out everywhere; purge after 30 days. */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Type DELETE and your password to confirm" }, { status: 400 });
  const [u] = await (await db()).select().from(tables.users).where(eq(tables.users.id, user.id));
  if (!u || !(await verifyPassword(p.data.password, u.passwordHash))) return Response.json({ error: "Wrong password" }, { status: 403 });
  const r = await requestDeletion(await getDb(), user.id);
  (await cookies()).delete("kvaos_session");
  return Response.json({ ok: true, purgeAfter: r.purgeAfter });
}