import { getDb } from "@kvaos/db";
import { captureException, handleStripeEvent, verifyStripeSignature, type StripeEvent } from "@kvaos/agent";
import { notify } from "@/lib/server/notify";

export const dynamic = "force-dynamic";

/**
 * Stripe → POST /api/billing/webhook. The signature (STRIPE_WEBHOOK_SECRET) is checked on the raw body; each event
 * is applied once (stored by id in the same transaction as its ledger grant). Answers 2xx only after it is stored,
 * so Stripe retries anything that failed (docs/runbooks/payment-webhook-failure.md).
 */
export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return Response.json({ error: "Webhook secret not configured" }, { status: 503 });
  const raw = await req.text();
  if (!verifyStripeSignature(raw, req.headers.get("stripe-signature"), secret)) return Response.json({ error: "Bad signature" }, { status: 400 });
  let event: StripeEvent;
  try {
    event = JSON.parse(raw) as StripeEvent;
  } catch {
    return Response.json({ error: "Bad JSON" }, { status: 400 });
  }
  try {
    const out = await handleStripeEvent(await getDb(), event);
    if (out.notify) await notify({ ...out.notify, roles: ["owner"], link: "/app/settings/billing" }).catch(() => {});
    return Response.json({ received: true, status: out.status, effects: out.effects });
  } catch (e) {
    await captureException(e, { where: "billing.webhook", type: event.type, event: event.id });
    return Response.json({ error: "Processing failed; Stripe will retry" }, { status: 500 });
  }
}