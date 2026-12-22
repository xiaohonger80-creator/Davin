import { z } from "zod";
import { getDb } from "@kvaos/db";
import { handleStripeEvent, type StripeEvent } from "@kvaos/agent";
import { PLANS, TOPUPS } from "@kvaos/shared";
import { guardWorkspace } from "@/lib/server/guard";
import { notify } from "@/lib/server/notify";

export const dynamic = "force-dynamic";

/**
 * LOCAL TEST MODE ONLY (never in production, refused when NODE_ENV=production unless KVAOS_BILLING_SIMULATOR=1
 * on a staging box): feeds the same Stripe event shapes through the same handler that the real webhook uses, so the
 * whole upgrade → credits → limits → invoice → downgrade path can be tested without a Stripe account.
 */
const enabled = () => process.env.NODE_ENV !== "production" || process.env.KVAOS_BILLING_SIMULATOR === "1";

const Body = z.object({ action: z.enum(["subscribe", "downgrade", "cancel", "topup", "payment_failed"]), plan: z.enum(["creator", "pro", "studio"]).optional(), topup: z.enum(["topup_1k", "topup_5k", "topup_20k"]).optional() });

export async function POST(req: Request) {
  if (!enabled()) return Response.json({ error: "Not available" }, { status: 404 });
  const g = await guardWorkspace("billing");
  if (g.error) return g.error;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  const ws = g.user.workspaceId;
  const now = Math.floor(Date.now() / 1000);
  const id = (s: string) => `evt_sim_${s}_${crypto.randomUUID().slice(0, 8)}`;
  const customer = `cus_sim_${ws}`;
  const sub = `sub_sim_${ws}`;
  const events: StripeEvent[] = [];
  const subEvent = (plan: string, status = "active"): StripeEvent => ({ id: id("sub"), type: "customer.subscription.updated", data: { object: { id: sub, customer, status, current_period_end: now + 30 * 86400, metadata: { workspaceId: ws, plan }, items: { data: [{ price: { id: `price_sim_${plan}`, metadata: { plan } } }] } } } });
  const b = p.data;
  if (b.action === "subscribe" || b.action === "downgrade") {
    const plan = b.plan ?? "pro";
    if (b.action === "subscribe") events.push({ id: id("co"), type: "checkout.session.completed", data: { object: { id: `cs_sim_${now}`, mode: "subscription", customer, subscription: sub, client_reference_id: ws, metadata: { workspaceId: ws, plan } } } });
    events.push(subEvent(plan));
    events.push({ id: id("inv"), type: "invoice.paid", data: { object: { id: `in_sim_${now}_${plan}`, customer, subscription: sub, billing_reason: b.action === "subscribe" ? "subscription_create" : "subscription_update", number: `SIM-${String(now).slice(-6)}`, amount_paid: PLANS[plan].priceCents, currency: "usd", hosted_invoice_url: null, invoice_pdf: null, metadata: { workspaceId: ws }, lines: { data: [{ price: { id: `price_sim_${plan}`, metadata: { plan } }, period: { start: now, end: now + 30 * 86400 } }] } } } });
  } else if (b.action === "cancel") {
    events.push({ id: id("del"), type: "customer.subscription.deleted", data: { object: { id: sub, customer, metadata: { workspaceId: ws } } } });
  } else if (b.action === "topup") {
    const t = TOPUPS.find((x) => x.id === (b.topup ?? "topup_1k"))!;
    events.push({ id: id("top"), type: "checkout.session.completed", data: { object: { id: `cs_sim_top_${now}`, mode: "payment", payment_status: "paid", customer, amount_total: t.priceCents, currency: "usd", metadata: { workspaceId: ws, kind: "topup", topup: t.id, credits: String(t.credits) } } } });
  } else {
    events.push({ id: id("fail"), type: "invoice.payment_failed", data: { object: { id: `in_sim_fail_${now}`, customer, amount_due: 1500, attempt_count: 1, metadata: { workspaceId: ws } } } });
  }
  const db = await getDb();
  const results = [];
  for (const e of events) {
    const out = await handleStripeEvent(db, e);
    if (out.notify) await notify({ ...out.notify, roles: ["owner"], link: "/app/settings/billing" }).catch(() => {});
    results.push({ type: e.type, ...out });
  }
  return Response.json({ simulated: true, results });
}