import { z } from "zod";
import { getDb } from "@kvaos/db";
import { billingSummary, stripeProvider, track } from "@kvaos/agent";
import { appUrl } from "@/lib/server/auth";
import { guardWorkspace } from "@/lib/server/guard";
import { db, eq, tables } from "@/lib/server/db";

export const dynamic = "force-dynamic";

const Body = z.union([
  z.object({ kind: z.literal("plan"), plan: z.enum(["creator", "pro", "studio"]) }),
  z.object({ kind: z.literal("topup"), topup: z.enum(["topup_1k", "topup_5k", "topup_20k"]) }),
]);

/** Owner only: start Stripe Checkout for a plan or a credit pack. Returns the Checkout URL. */
export async function POST(req: Request) {
  const g = await guardWorkspace("billing");
  if (g.error) return g.error;
  if (!g.user.verified) return Response.json({ error: "Verify your email first / សូមបញ្ជាក់អ៊ីមែលជាមុនសិន" }, { status: 403 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  if (!stripeProvider.configured()) return Response.json({ error: "Payments are not connected yet (STRIPE_SECRET_KEY). / ការបង់ប្រាក់មិនទាន់ភ្ជាប់។", code: "not_configured" }, { status: 503 });
  const summary = await billingSummary(await getDb(), g.user.workspaceId);
  if (p.data.kind === "plan" && summary.customerId && summary.status && !["canceled", "incomplete_expired"].includes(summary.status))
    return Response.json({ error: "You already have a subscription: change it in the billing portal.", code: "use_portal" }, { status: 409 });
  const base = await appUrl();
  try {
    const r = await stripeProvider.checkout({ workspaceId: g.user.workspaceId, customerId: summary.customerId, email: g.user.email, item: p.data, successUrl: `${base}/app/settings/billing?paid=1`, cancelUrl: `${base}/app/settings/billing?cancelled=1` });
    if (r.customerId && r.customerId !== summary.customerId) await (await db()).update(tables.workspaces).set({ customerId: r.customerId, billingProvider: "stripe" }).where(eq(tables.workspaces.id, g.user.workspaceId));
    void track("upgrade", g.user.id, { step: "checkout", item: p.data.kind === "plan" ? p.data.plan : p.data.topup }, req.headers.get("cookie")?.includes("kvaos_consent=yes") ?? false);
    return Response.json({ url: r.url });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}