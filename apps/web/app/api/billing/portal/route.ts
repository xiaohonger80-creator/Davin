import { getDb } from "@kvaos/db";
import { billingSummary, stripeProvider } from "@kvaos/agent";
import { appUrl } from "@/lib/server/auth";
import { guardWorkspace } from "@/lib/server/guard";

export const dynamic = "force-dynamic";

/** Owner only: Stripe Customer Portal (change plan, card, invoices, cancel). */
export async function POST() {
  const g = await guardWorkspace("billing");
  if (g.error) return g.error;
  const s = await billingSummary(await getDb(), g.user.workspaceId);
  if (!stripeProvider.configured() || !s.customerId) return Response.json({ error: "No billing account yet. Choose a plan first.", code: "no_customer" }, { status: 409 });
  try {
    return Response.json(await stripeProvider.portal!({ customerId: s.customerId, returnUrl: `${await appUrl()}/app/settings/billing` }));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}