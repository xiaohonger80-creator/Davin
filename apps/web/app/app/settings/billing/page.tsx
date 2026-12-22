import Link from "next/link";
import { getDb } from "@kvaos/db";
import { billingSummary, stripeProvider, stripeTestMode } from "@kvaos/agent";
import { can, PLANS, PLAN_ORDER, TOPUPS } from "@kvaos/shared";
import { requireUser } from "@/lib/server/auth";
import { getLocale } from "@/lib/server/i18n";
import { ApiForm } from "@/components/ui/ApiForm";
import { SettingsNav } from "@/components/SettingsNav";

export const dynamic = "force-dynamic";

const money = (cents: number, cur = "usd") => new Intl.NumberFormat("en-US", { style: "currency", currency: cur.toUpperCase() }).format(cents / 100);

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ paid?: string; cancelled?: string }> }) {
  const user = await requireUser();
  const l = await getLocale();
  const sp = await searchParams;
  const s = await billingSummary(await getDb(), user.workspaceId);
  const owner = can(user.role, "billing");
  const stripe = stripeProvider.configured();
  const simulator = process.env.NODE_ENV !== "production" || process.env.KVAOS_BILLING_SIMULATOR === "1";
  const cur = PLANS[s.plan];
  const k = (km: string, en: string) => (l === "km" ? km : en);
  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <SettingsNav active="billing" l={l} />
      <h1 className="text-2xl font-bold">{k("ការបង់ប្រាក់ និងគម្រោង", "Billing and plan")}</h1>
      {sp.paid ? <p role="status" className="card border-success p-3 text-success">{k("អរគុណ! ការបង់ប្រាក់ត្រូវបានទទួល។ ក្រេឌីតនឹងបង្ហាញភ្លាមៗពេល Stripe បញ្ជាក់។", "Thank you! Payment received. Credits appear as soon as Stripe confirms it.")}</p> : null}
      {sp.cancelled ? <p role="status" className="card p-3 text-muted">{k("បានបោះបង់ការបង់ប្រាក់។", "Checkout was cancelled.")}</p> : null}
      {s.status === "past_due" ? <p role="alert" className="card border-danger p-3 text-danger">{k("ការបង់ប្រាក់ចុងក្រោយបរាជ័យ។ សូមធ្វើបច្ចុប្បន្នភាពកាតក្នុងផ្ទាំងវិក្កយបត្រ។", "The last payment failed. Update your card in the billing portal.")}</p> : null}

      <section className="grid gap-4 sm:grid-cols-3">
        <div className="card p-4">
          <p className="text-sm text-muted">{k("គម្រោងបច្ចុប្បន្ន", "Current plan")}</p>
          <p className="text-2xl font-bold">{cur.name[l]}</p>
          <p className="text-xs text-muted">{s.status ?? k("ឥតគិតថ្លៃ", "free")}{s.periodEnd ? ` · ${k("បន្តនៅ", "renews")} ${new Date(s.periodEnd).toLocaleDateString()}` : ""}</p>
        </div>
        <div className="card p-4">
          <p className="text-sm text-muted">{k("សមតុល្យក្រេឌីត", "Credit balance")}</p>
          <p className="text-2xl font-bold" data-testid="balance">{s.balance.toLocaleString()}</p>
          <Link href="/app/settings/usage" className="text-xs text-accent underline">{k("មើលការប្រើប្រាស់", "See usage")}</Link>
        </div>
        <div className="card p-4">
          <p className="text-sm text-muted">{k("ដែនកំណត់", "Limits")}</p>
          <p className="text-sm">{cur.tiers.join(", ")} · {cur.maxFps} fps · {cur.maxProjects ?? "∞"} {k("គម្រោង", "projects")} · {cur.seats} {k("កៅអី", "seats")}{cur.watermark ? ` · ${k("មានស្លាកសញ្ញា", "watermark")}` : ""}</p>
        </div>
      </section>

      {!owner ? (
        <p className="card p-4 text-sm text-muted">{k("មានតែម្ចាស់កន្លែងធ្វើការទេដែលអាចផ្លាស់ប្ដូរការបង់ប្រាក់។", "Only the workspace owner can change billing.")}</p>
      ) : (
        <>
          {!stripe ? (
            <p className="card border-warning p-4 text-sm text-warning">
              {k("Stripe មិនទាន់ភ្ជាប់ (STRIPE_SECRET_KEY)។ ប៊ូតុងទិញនឹងដំណើរការនៅពេលម្ចាស់ប្រព័ន្ធបន្ថែមគន្លឹះ test-mode។", "Stripe is not connected yet (STRIPE_SECRET_KEY). Purchase buttons work once the operator adds test-mode keys.")}
            </p>
          ) : stripeTestMode() ? (
            <p className="text-xs text-muted">Stripe test mode — use card 4242 4242 4242 4242.</p>
          ) : null}
          <section className="space-y-3">
            <h2 className="text-lg font-bold">{k("ផ្លាស់ប្ដូរគម្រោង", "Change plan")}</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {PLAN_ORDER.map((id) => (
                <div key={id} className={`card flex flex-col gap-2 p-4 ${id === s.plan ? "border-primary" : ""}`}>
                  <p className="font-bold">{PLANS[id].name[l]}</p>
                  <p className="text-xl font-bold">{money(PLANS[id].priceCents)}<span className="text-xs font-normal text-muted">/{k("ខែ", "mo")}</span></p>
                  <p className="text-xs text-muted">{PLANS[id].monthlyCredits.toLocaleString()} {k("ក្រេឌីត/ខែ", "credits/mo")}</p>
                  {id === s.plan ? (
                    <span className="mt-auto text-sm text-success">✓ {k("គម្រោងបច្ចុប្បន្ន", "Current")}</span>
                  ) : id === "free" ? null : s.customerId && s.status && s.status !== "canceled" ? (
                    <ApiForm endpoint="/api/billing/portal" label={k("ប្ដូរក្នុងផ្ទាំង", "Change in portal")} className="mt-auto" />
                  ) : (
                    <ApiForm endpoint="/api/billing/checkout" body={{ kind: "plan", plan: id }} label={k("ដំឡើង", "Upgrade")} buttonClass="btn btn-primary" className="mt-auto" />
                  )}
                </div>
              ))}
            </div>
            {s.customerId ? <ApiForm endpoint="/api/billing/portal" label={k("បើកផ្ទាំងវិក្កយបត្រ (កាត វិក្កយបត្រ បោះបង់)", "Open billing portal (card, invoices, cancel)")} /> : null}
          </section>
          <section className="space-y-3">
            <h2 className="text-lg font-bold">{k("ទិញក្រេឌីតបន្ថែម", "Buy more credits")}</h2>
            <div className="flex flex-wrap gap-3">
              {TOPUPS.map((t) => (
                <ApiForm key={t.id} endpoint="/api/billing/checkout" body={{ kind: "topup", topup: t.id }} label={`${t.credits.toLocaleString()} · ${money(t.priceCents)}`} />
              ))}
            </div>
            <p className="text-xs text-muted">
              {s.providers.filter((p) => p.id !== "stripe").map((p) => `${p.label}: ${p.configured ? k("ភ្ជាប់រួច", "connected") : k("នឹងមកដល់ឆាប់ៗ", "coming soon")}`).join(" · ")}
            </p>
          </section>
          {simulator ? (
            <section className="card space-y-3 border-dashed p-4">
              <h2 className="font-bold">{k("ការធ្វើតេស្តក្នុងម៉ាស៊ីន (មិនមែនផលិតកម្ម)", "Local test mode (not in production)")}</h2>
              <p className="text-xs text-muted">{k("ផ្ញើព្រឹត្តិការណ៍ Stripe ក្លែងតាមផ្លូវដូចគ្នានឹង webhook ពិត។", "Sends simulated Stripe events through the same handler as the real webhook.")}</p>
              <div className="flex flex-wrap gap-2">
                {(["creator", "pro", "studio"] as const).map((p) => (
                  <ApiForm key={p} endpoint="/api/billing/simulate" body={{ action: "subscribe", plan: p }} label={`Simulate ${p}`} />
                ))}
                <ApiForm endpoint="/api/billing/simulate" body={{ action: "downgrade", plan: "creator" }} label="Simulate downgrade → creator" />
                <ApiForm endpoint="/api/billing/simulate" body={{ action: "topup", topup: "topup_1k" }} label="Simulate top-up 1k" />
                <ApiForm endpoint="/api/billing/simulate" body={{ action: "payment_failed" }} label="Simulate failed payment" />
                <ApiForm endpoint="/api/billing/simulate" body={{ action: "cancel" }} label="Simulate cancel" />
              </div>
            </section>
          ) : null}
        </>
      )}

      <section className="space-y-2">
        <h2 className="text-lg font-bold">{k("វិក្កយបត្រ", "Invoices")}</h2>
        {s.invoices.length === 0 ? (
          <p className="text-sm text-muted">{k("មិនទាន់មានវិក្កយបត្រ។", "No invoices yet.")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm" data-testid="invoices">
              <thead><tr className="border-b border-line text-muted"><th className="py-2">{k("កាលបរិច្ឆេទ", "Date")}</th><th>{k("លេខ", "Number")}</th><th>{k("ប្រភេទ", "Type")}</th><th>{k("ចំនួន", "Amount")}</th><th>{k("ក្រេឌីត", "Credits")}</th><th>{k("ស្ថានភាព", "Status")}</th><th></th></tr></thead>
              <tbody>
                {s.invoices.map((i) => (
                  <tr key={i.id} className="border-b border-line/60">
                    <td className="py-2">{new Date(i.createdAt).toLocaleDateString()}</td>
                    <td>{i.number ?? i.id.slice(0, 12)}</td>
                    <td>{i.kind}</td>
                    <td>{money(i.amountCents, i.currency)}</td>
                    <td>{i.credits.toLocaleString()}</td>
                    <td>{i.status}</td>
                    <td>{i.hostedUrl ? <a className="text-accent underline" href={i.hostedUrl} target="_blank" rel="noopener noreferrer">{k("មើល", "View")}</a> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
