import { z } from "zod";
import { getDb } from "@kvaos/db";
import { rateLimit, sendEmail } from "@kvaos/agent";
import { clientIp } from "@/lib/server/guard";

export const dynamic = "force-dynamic";

const Body = z.object({ name: z.string().trim().min(1).max(80), email: z.string().trim().email().max(200), topic: z.enum(["sales", "support", "press", "legal", "other"]), message: z.string().trim().min(5).max(4000), website: z.string().max(0).optional() });

/** Contact form → support inbox (SUPPORT_EMAIL). `website` is a honeypot field for bots. */
export async function POST(req: Request) {
  const rl = await rateLimit("public", `contact:${clientIp(req)}`);
  if (!rl.ok) return Response.json({ error: "Too many messages; try again later." }, { status: 429 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Please fill in every field." }, { status: 400 });
  await sendEmail(await getDb(), { to: process.env.SUPPORT_EMAIL ?? "support@localhost", subject: `[contact:${p.data.topic}] ${p.data.name}`, text: `From: ${p.data.name} <${p.data.email}>\n\n${p.data.message}`, tag: "contact" });
  return Response.json({ ok: true });
}