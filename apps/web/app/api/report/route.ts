import { z } from "zod";
import { getDb } from "@kvaos/db";
import { rateLimit, reportAbuse } from "@kvaos/agent";
import { clientIp } from "@/lib/server/guard";

export const dynamic = "force-dynamic";

const Body = z.object({ shareId: z.string().min(6).max(64), reason: z.enum(["impersonation", "no_consent", "copyright", "sexual", "violence", "hate", "spam", "other"]), detail: z.string().trim().max(2000).default(""), contact: z.string().trim().max(200).optional() });

/** Abuse / takedown report from a public watch or review page → admin moderation queue. No account needed. */
export async function POST(req: Request) {
  const rl = await rateLimit("public", `report:${clientIp(req)}`);
  if (!rl.ok) return Response.json({ error: "Too many reports; try again later." }, { status: 429 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Invalid report" }, { status: 400 });
  try {
    await reportAbuse(await getDb(), { shareId: p.data.shareId, reason: p.data.reason, detail: p.data.detail, reporter: p.data.contact ?? null });
    return Response.json({ ok: true });
  } catch {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
}