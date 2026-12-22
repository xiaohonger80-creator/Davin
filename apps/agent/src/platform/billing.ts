import { and, eq, inArray, ledger, newId, tables, type DB } from "@kvaos/db";
import { clampAutonomy, isPlanId, PLANS, TOPUPS, type Autonomy, type PlanId, type TopupId } from "@kvaos/shared";
import { audit } from "./audit";
import { stripeApi, stripeConfigured } from "./stripe";
import { metrics } from "./telemetry";

/**
 * Billing (master prompt §20.5). The credits ledger stays the only place balances come from: a paid invoice adds
 * a `grant` row, a top-up adds a `grant` row; nothing else touches money. Every webhook event is stored once
 * (billing_events.id = provider event id) in the same transaction as its effects, so retries never double-grant.
 *
 * Payment providers are adapters. Stripe is built in; ABA PayWay and Bakong KHQR have slots (`LOCAL_PROVIDERS`)
 * to fill once the merchant accounts are approved.
 */

export type CheckoutItem = { kind: "plan"; plan: Exclude<PlanId, "free"> } | { kind: "topup"; topup: TopupId };

export type PaymentProvider = {
  id: "stripe" | "aba_payway" | "bakong_khqr";
  label: string;
  configured: () => boolean;
  checkout: (a: { workspaceId: string; customerId?: string | null; email: string; item: CheckoutItem; successUrl: string; cancelUrl: string }) => Promise<{ url: string; customerId?: string }>;
  portal?: (a: { customerId: string; returnUrl: string }) => Promise<{ url: string }>;
};

const priceEnv = (item: CheckoutItem) => (item.kind === "plan" ? `STRIPE_PRICE_${item.plan.toUpperCase()}` : `STRIPE_PRICE_${item.topup.replace("topup_", "TOPUP_").toUpperCase()}`);
export const priceIdFor = (item: CheckoutItem) => process.env[priceEnv(item)] ?? null;

/** Map a Stripe Price id back to a plan (env), else the price's metadata.plan. */
export const planForPrice = (price: { id?: string; metadata?: Record<string, string> } | null | undefined): PlanId | null => {
  if (!price) return null;
  for (const p of ["creator", "pro", "studio"] as const) if (price.id && process.env[`STRIPE_PRICE_${p.toUpperCase()}`] === price.id) return p;
  return isPlanId(price.metadata?.plan) ? price.metadata.plan : null;
};

export const stripeProvider: PaymentProvider = {
  id: "stripe",
  label: "Card (Stripe)",
  configured: stripeConfigured,
  checkout: async ({ workspaceId, customerId, email, item, successUrl, cancelUrl }) => {
    const price = priceIdFor(item);
    if (!price) throw new Error(`Missing ${priceEnv(item)} in .env`);
    let customer = customerId ?? undefined;
    if (!customer) {
      const c = await stripeApi<{ id: string }>("customers", { email, metadata: { workspaceId } }, { idempotencyKey: `cust_${workspaceId}` });
      customer = c.id;
    }
    const credits = item.kind === "topup" ? TOPUPS.find((t) => t.id === item.topup)!.credits : undefined;
    const session = await stripeApi<{ url: string }>("checkout/sessions", {
      mode: item.kind === "plan" ? "subscription" : "payment",
      customer,
      client_reference_id: workspaceId,
      line_items: [{ price, quantity: 1 }],
      success_url: successUrl,
      cancel_url: cancelUrl,
      allow_promotion_codes: "true",
      metadata: { workspaceId, kind: item.kind, ...(item.kind === "plan" ? { plan: item.plan } : { topup: item.topup, credits: String(credits) }) },
      ...(item.kind === "plan" ? { subscription_data: { metadata: { workspaceId, plan: item.plan } } } : { invoice_creation: { enabled: "true" } }),
    });
    return { url: session.url, customerId: customer };
  },
  portal: async ({ customerId, returnUrl }) => stripeApi<{ url: string }>("billing_portal/sessions", { customer: customerId, return_url: returnUrl }),
};

const notYet = (label: string): PaymentProvider["checkout"] => async () => {
  throw new Error(`${label} is not connected yet (merchant account pending)`);
};

/** Slots for Cambodian payment methods: fill in with the official merchant APIs after approval. */
export const LOCAL_PROVIDERS: PaymentProvider[] = [
  { id: "aba_payway", label: "ABA PayWay", configured: () => !!(process.env.ABA_PAYWAY_MERCHANT_ID && process.env.ABA_PAYWAY_API_KEY), checkout: notYet("ABA PayWay") },
  { id: "bakong_khqr", label: "Bakong KHQR", configured: () => !!process.env.BAKONG_MERCHANT_ID, checkout: notYet("Bakong KHQR") },
];
export const paymentProviders = (): PaymentProvider[] => [stripeProvider, ...LOCAL_PROVIDERS];

/* ---------------- webhook handling ---------------- */

type StripeObj = Record<string, unknown> & { id: string; metadata?: Record<string, string> };
export type StripeEvent = { id: string; type: string; data: { object: StripeObj } };

const str = (v: unknown) => (typeof v === "string" ? v : v && typeof v === "object" && "id" in v ? String((v as { id: unknown }).id) : null);
const date = (sec: unknown) => (typeof sec === "number" ? new Date(sec * 1000) : null);

const findWorkspace = async (db: Pick<DB, "select">, obj: StripeObj) => {
  const wsId = obj.metadata?.workspaceId ?? (obj.client_reference_id as string | undefined) ?? ((obj.subscription_details as { metadata?: Record<string, string> } | undefined)?.metadata?.workspaceId ?? null);
  if (wsId) {
    const [w] = await db.select().from(tables.workspaces).where(eq(tables.workspaces.id, wsId));
    if (w) return w;
  }
  const customer = str(obj.customer);
  if (customer) {
    const [w] = await db.select().from(tables.workspaces).where(eq(tables.workspaces.customerId, customer));
    if (w) return w;
  }
  return null;
};

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** Apply a plan to a workspace; on a downgrade, projects keep working but lose what the lower plan lacks. */
export const setPlan = async (tx: Tx | DB, workspaceId: string, plan: PlanId, by: { actorId?: string | null; source: string }) => {
  const [w] = await tx.select().from(tables.workspaces).where(eq(tables.workspaces.id, workspaceId));
  if (!w || w.plan === plan) return { changed: false, from: w?.plan ?? null };
  await tx.update(tables.workspaces).set({ plan }).where(eq(tables.workspaces.id, workspaceId));
  // Autonomy above the new plan's maximum is lowered (e.g. L3 → L2 when leaving Pro).
  const projects = await tx.select({ id: tables.projects.id, autonomy: tables.projects.autonomy }).from(tables.projects).where(eq(tables.projects.workspaceId, workspaceId));
  const lowered: string[] = [];
  for (const p of projects) {
    const next = clampAutonomy(plan, p.autonomy as Autonomy);
    if (next !== p.autonomy) {
      await tx.update(tables.projects).set({ autonomy: next }).where(eq(tables.projects.id, p.id));
      lowered.push(p.id);
    }
  }
  await audit(tx, { actorId: by.actorId, action: "plan.change", targetType: "workspace", targetId: workspaceId, workspaceId, detail: { from: w.plan, to: plan, source: by.source, autonomyLowered: lowered } });
  return { changed: true, from: w.plan, lowered };
};

export type WebhookOutcome = { status: "processed" | "duplicate" | "ignored"; workspaceId?: string | null; effects: string[]; notify?: { workspaceId: string; kind: "payment_failed"; title: string; body: string } };

export const handleStripeEvent = async (db: DB, event: StripeEvent): Promise<WebhookOutcome> => {
  metrics.inc("billing_webhooks_total", { type: event.type });
  return db.transaction(async (tx) => {
    const obj = event.data.object;
    const ws = await findWorkspace(tx, obj);
    const stored = await tx
      .insert(tables.billingEvents)
      .values({ id: event.id, provider: "stripe", type: event.type, workspaceId: ws?.id ?? null, payload: event as unknown as Record<string, unknown> })
      .onConflictDoNothing()
      .returning({ id: tables.billingEvents.id });
    if (!stored.length) return { status: "duplicate" as const, workspaceId: ws?.id, effects: [] };
    if (!ws) {
      await tx.update(tables.billingEvents).set({ status: "ignored", error: "no workspace" }).where(eq(tables.billingEvents.id, event.id));
      return { status: "ignored" as const, effects: [] };
    }
    const effects: string[] = [];
    let notify: WebhookOutcome["notify"];

    switch (event.type) {
      case "checkout.session.completed": {
        const customer = str(obj.customer);
        if (customer && ws.customerId !== customer) await tx.update(tables.workspaces).set({ customerId: customer, billingProvider: "stripe" }).where(eq(tables.workspaces.id, ws.id));
        if (obj.mode === "subscription") {
          await tx.update(tables.workspaces).set({ subscriptionId: str(obj.subscription) }).where(eq(tables.workspaces.id, ws.id));
          effects.push("subscription linked");
        } else if (obj.mode === "payment" && obj.payment_status === "paid") {
          const credits = Number(obj.metadata?.credits ?? 0);
          if (credits > 0) {
            await ledger.grant(tx, ws.id, credits, `Top-up ${credits} credits (Stripe ${obj.id})`);
            await tx.insert(tables.invoices).values({ id: `inv_${event.id}`, workspaceId: ws.id, provider: "stripe", number: str(obj.invoice), status: "paid", kind: "topup", amountCents: Number(obj.amount_total ?? 0), currency: String(obj.currency ?? "usd"), credits, hostedUrl: null }).onConflictDoNothing();
            await audit(tx, { action: "credits.topup", targetType: "workspace", targetId: ws.id, workspaceId: ws.id, detail: { credits, amountCents: obj.amount_total, session: obj.id } });
            effects.push(`granted ${credits}`);
          }
        }
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated": {
        const items = (obj.items as { data?: Array<{ price?: { id?: string; metadata?: Record<string, string> } }> } | undefined)?.data ?? [];
        const plan = planForPrice(items[0]?.price) ?? (isPlanId(obj.metadata?.plan) ? obj.metadata!.plan as PlanId : null);
        const status = String(obj.status ?? "");
        await tx.update(tables.workspaces).set({ subscriptionId: obj.id, subscriptionStatus: status, currentPeriodEnd: date(obj.current_period_end), customerId: str(obj.customer) ?? ws.customerId, billingProvider: "stripe" }).where(eq(tables.workspaces.id, ws.id));
        const effective: PlanId = ["active", "trialing", "past_due"].includes(status) && plan ? plan : "free";
        const r = await setPlan(tx, ws.id, effective, { source: event.type });
        effects.push(`status ${status}`, r.changed ? `plan ${r.from} → ${effective}` : `plan ${effective}`);
        break;
      }
      case "customer.subscription.deleted": {
        await tx.update(tables.workspaces).set({ subscriptionStatus: "canceled", subscriptionId: null }).where(eq(tables.workspaces.id, ws.id));
        const r = await setPlan(tx, ws.id, "free", { source: event.type });
        effects.push(r.changed ? `plan ${r.from} → free` : "plan free");
        break;
      }
      case "invoice.paid": {
        const lines = (obj.lines as { data?: Array<{ price?: { id?: string; metadata?: Record<string, string> }; period?: { start?: number; end?: number } }> } | undefined)?.data ?? [];
        const plan = planForPrice(lines[0]?.price) ?? (isPlanId(ws.plan) && ws.plan !== "free" ? ws.plan : null);
        const isSub = !!obj.subscription && String(obj.billing_reason ?? "").startsWith("subscription");
        const credits = isSub && plan ? PLANS[plan].monthlyCredits : 0;
        await tx
          .insert(tables.invoices)
          .values({ id: obj.id, workspaceId: ws.id, provider: "stripe", number: (obj.number as string) ?? null, status: "paid", kind: isSub ? "subscription" : "topup", amountCents: Number(obj.amount_paid ?? 0), currency: String(obj.currency ?? "usd"), credits, hostedUrl: (obj.hosted_invoice_url as string) ?? null, pdfUrl: (obj.invoice_pdf as string) ?? null, periodStart: date(lines[0]?.period?.start), periodEnd: date(lines[0]?.period?.end) })
          .onConflictDoUpdate({ target: tables.invoices.id, set: { status: "paid", hostedUrl: (obj.hosted_invoice_url as string) ?? null, pdfUrl: (obj.invoice_pdf as string) ?? null, credits } });
        if (credits > 0) {
          await ledger.grant(tx, ws.id, credits, `${PLANS[plan!].name.en} plan: ${credits} monthly credits (invoice ${obj.number ?? obj.id})`);
          await audit(tx, { action: "credits.plan_grant", targetType: "workspace", targetId: ws.id, workspaceId: ws.id, detail: { plan, credits, invoice: obj.id, amountCents: obj.amount_paid } });
          effects.push(`granted ${credits}`);
        }
        if (ws.subscriptionStatus === "past_due") await tx.update(tables.workspaces).set({ subscriptionStatus: "active" }).where(eq(tables.workspaces.id, ws.id));
        metrics.inc("revenue_cents_total", { currency: String(obj.currency ?? "usd") }, Number(obj.amount_paid ?? 0));
        break;
      }
      case "invoice.payment_failed": {
        await tx
          .insert(tables.invoices)
          .values({ id: obj.id, workspaceId: ws.id, provider: "stripe", number: (obj.number as string) ?? null, status: "failed", amountCents: Number(obj.amount_due ?? 0), currency: String(obj.currency ?? "usd"), hostedUrl: (obj.hosted_invoice_url as string) ?? null })
          .onConflictDoUpdate({ target: tables.invoices.id, set: { status: "failed" } });
        await tx.update(tables.workspaces).set({ subscriptionStatus: "past_due" }).where(eq(tables.workspaces.id, ws.id));
        await audit(tx, { action: "billing.payment_failed", targetType: "workspace", targetId: ws.id, workspaceId: ws.id, detail: { invoice: obj.id, attempt: obj.attempt_count } });
        notify = { workspaceId: ws.id, kind: "payment_failed", title: "ការបង់ប្រាក់មិនបានសម្រេច / Payment failed", body: "Please update your card in Billing. Your plan stays active while Stripe retries. / សូមធ្វើបច្ចុប្បន្នភាពកាតរបស់អ្នក។" };
        effects.push("payment failed");
        break;
      }
      default:
        await tx.update(tables.billingEvents).set({ status: "ignored" }).where(eq(tables.billingEvents.id, event.id));
        return { status: "ignored" as const, workspaceId: ws.id, effects };
    }
    return { status: "processed" as const, workspaceId: ws.id, effects, notify };
  });
};

export const billingSummary = async (db: DB, workspaceId: string) => {
  const [w] = await db.select().from(tables.workspaces).where(eq(tables.workspaces.id, workspaceId));
  const invoices = await db.select().from(tables.invoices).where(eq(tables.invoices.workspaceId, workspaceId));
  invoices.sort((a, b) => +b.createdAt - +a.createdAt);
  return {
    plan: (w?.plan ?? "free") as PlanId,
    status: w?.subscriptionStatus ?? null,
    periodEnd: w?.currentPeriodEnd ?? null,
    customerId: w?.customerId ?? null,
    balance: await ledger.balance(db, workspaceId),
    invoices,
    providers: paymentProviders().map((p) => ({ id: p.id, label: p.label, configured: p.configured() })),
  };
};

/** Credits granted by admins carry a reason and go to the audit log (money movement). */
export const adminGrant = async (db: DB, a: { workspaceId: string; amount: number; reason: string; actorId: string; actorEmail: string; ip?: string | null }) => {
  if (!Number.isInteger(a.amount) || a.amount === 0 || Math.abs(a.amount) > 1_000_000) throw new Error("Amount must be a whole number between −1,000,000 and 1,000,000");
  if (a.reason.trim().length < 3) throw new Error("A reason is required");
  return db.transaction(async (tx) => {
    if (a.amount > 0) await ledger.grant(tx, a.workspaceId, a.amount, `Admin: ${a.reason}`);
    else await ledger.adjust(tx, a.workspaceId, a.amount, `Admin: ${a.reason}`);
    await audit(tx, { actorId: a.actorId, actorEmail: a.actorEmail, action: a.amount > 0 ? "credits.grant" : "credits.adjust", targetType: "workspace", targetId: a.workspaceId, workspaceId: a.workspaceId, detail: { amount: a.amount, reason: a.reason }, ip: a.ip });
  });
};

export const workspaceOwners = async (db: DB, workspaceIds: string[]) =>
  workspaceIds.length ? db.select().from(tables.workspaceMembers).where(and(inArray(tables.workspaceMembers.workspaceId, workspaceIds), eq(tables.workspaceMembers.role, "owner"))) : [];

export const newEventId = () => newId("evt");
