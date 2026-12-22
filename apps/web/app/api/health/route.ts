import { getRaw } from "@kvaos/db";
import { queueDepth } from "@/lib/server/renders";

export const dynamic = "force-dynamic";

/** Uptime checks: 200 when the database answers; no secrets or user data. */
export async function GET() {
  const t0 = Date.now();
  try {
    const raw = await getRaw();
    await raw.query("SELECT 1");
    return Response.json({ ok: true, db: raw.kind, dbMs: Date.now() - t0, queue: queueDepth(), release: process.env.KVAOS_RELEASE ?? "dev", time: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ ok: false, error: "database unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}