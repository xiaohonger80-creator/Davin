import Link from "next/link";
import type { Metadata } from "next";
import { PLANS, PLAN_ORDER, RENDER_TIERS, TOPUPS } from "@kvaos/shared";
import { getLocale } from "@/lib/server/i18n";
import { FAQ, hrefFor } from "@/lib/site/copy";
import { pageMeta } from "@/lib/site/seo";
import { JsonLd, SiteShell } from "@/components/site/SiteShell";

const T = { km: "តម្លៃ", en: "Pricing" };
const D = { km: "ចាប់ផ្ដើមឥតគិតថ្លៃ។ ដំឡើងពេលអ្នកត្រូវការគុណភាពខ្ពស់ ក្រុម ឬ API។", en: "Start free. Upgrade when you need higher quality, a team or the API." };

export async function generateMetadata(): Promise<Metadata> {
  const l = await getLocale();
  return pageMeta(l, "/pricing", `${T[l]} — Davin`, D[l]);
}

const yes = "✓";
const no = "—";

export default async function Pricing() {
  const l = await getLocale();
  const tierName = (id: string) => (RENDER_TIERS as Record<string, { label?: string }>)[id]?.label ?? id;
  const rows: Array<[string, (p: (typeof PLANS)[keyof typeof PLANS]) => string]> = [
    [l === "km" ? "ក្រេឌីតក្នុងមួយខែ" : "Credits per month", (p) => p.monthlyCredits.toLocaleString()],
    [l === "km" ? "គុណភាពបញ្ចេញ" : "Render quality", (p) => p.tiers.map(tierName).join(", ")],
    [l === "km" ? "ល្បឿនស៊ុមអតិបរមា" : "Max frame rate", (p) => `${p.maxFps} fps`],
    [l === "km" ? "គម្រោង" : "Projects", (p) => (p.maxProjects === null ? (l === "km" ? "គ្មានដែនកំណត់" : "Unlimited") : String(p.maxProjects))],
    [l === "km" ? "ស្លាកសញ្ញា (watermark)" : "Watermark", (p) => (p.watermark ? yes : no)],
    [l === "km" ? "ស្វ័យប្រវត្តិ Davin" : "Davin autopilot", (p) => p.maxAutonomy],
    [l === "km" ? "ឧបករណ៍ម៉ាក" : "Brand kit", (p) => (p.brandKit ? yes : no)],
    [l === "km" ? "សមាជិកក្រុម" : "Team seats", (p) => String(p.seats)],
    ["API / MCP", (p) => (p.api ? yes : no)],
  ];
  return (
    <SiteShell l={l} path="/pricing">
      <JsonLd data={{ "@context": "https://schema.org", "@type": "Product", name: "Davin", offers: PLAN_ORDER.map((id) => ({ "@type": "Offer", name: PLANS[id].name.en, price: (PLANS[id].priceCents / 100).toFixed(2), priceCurrency: "USD" })) }} />
      <section className="mx-auto max-w-6xl space-y-10 px-4 py-12">
        <header className="space-y-2 text-center">
          <h1 className="text-3xl font-bold">{T[l]}</h1>
          <p className="text-muted">{D[l]}</p>
        </header>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PLAN_ORDER.map((id) => {
            const p = PLANS[id];
            return (
              <div key={id} className={`card flex flex-col gap-3 p-5 ${id === "pro" ? "border-primary" : ""}`}>
                {id === "pro" ? <span className="self-start rounded bg-primary px-2 py-0.5 text-xs text-white">{l === "km" ? "ពេញនិយម" : "Popular"}</span> : null}
                <h2 className="text-lg font-bold">{p.name[l]}</h2>
                <p className="text-3xl font-bold">${p.priceCents / 100}<span className="text-sm font-normal text-muted">/{l === "km" ? "ខែ" : "month"}</span></p>
                <p className="text-sm text-muted">{p.monthlyCredits.toLocaleString()} {l === "km" ? "ក្រេឌីត/ខែ" : "credits/month"}</p>
                <Link href={id === "free" ? "/signup" : "/app/settings/billing"} className={`btn mt-auto ${id === "pro" ? "btn-primary" : ""}`}>
                  {id === "free" ? (l === "km" ? "ចាប់ផ្ដើមឥតគិតថ្លៃ" : "Start free") : (l === "km" ? `ជ្រើស ${p.name.km}` : `Choose ${p.name.en}`)}
                </Link>
              </div>
            );
          })}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <caption className="sr-only">{l === "km" ? "ប្រៀបធៀបគម្រោង" : "Plan comparison"}</caption>
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className="py-2 pr-3"></th>
                {PLAN_ORDER.map((id) => <th key={id} scope="col" className="py-2 pr-3">{PLANS[id].name[l]}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, f]) => (
                <tr key={label} className="border-b border-line/60">
                  <th scope="row" className="py-2 pr-3 font-normal text-muted">{label}</th>
                  {PLAN_ORDER.map((id) => <td key={id} className="py-2 pr-3">{f(PLANS[id])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card space-y-3 p-5">
          <h2 className="text-lg font-bold">{l === "km" ? "ទិញក្រេឌីតបន្ថែម" : "Credit top-ups"}</h2>
          <p className="text-sm text-muted">{l === "km" ? "ក្រេឌីតបន្ថែមមិនផុតកំណត់ ហើយប្រើបានគ្រប់គម្រោង។" : "Top-up credits never expire and work on every plan."}</p>
          <ul className="flex flex-wrap gap-3">
            {TOPUPS.map((t) => <li key={t.id} className="rounded-lg border border-line px-4 py-2 text-sm">{t.credits.toLocaleString()} {l === "km" ? "ក្រេឌីត" : "credits"} · <b>${t.priceCents / 100}</b></li>)}
          </ul>
          <p className="text-xs text-muted">{l === "km" ? "តម្លៃជាដុល្លារអាមេរិក។ ការបង់ប្រាក់តាមកាតតាម Stripe។ ABA PayWay និង Bakong KHQR នឹងមកដល់ឆាប់ៗ។" : "Prices in USD. Card payments via Stripe. ABA PayWay and Bakong KHQR coming soon."}</p>
        </div>
        <div className="mx-auto max-w-3xl space-y-2">
          <h2 className="text-xl font-bold">{l === "km" ? "សំណួរញឹកញាប់" : "FAQ"}</h2>
          {FAQ.map((f, i) => (
            <details key={i} className="card p-4">
              <summary className="cursor-pointer font-semibold">{f.q[l]}</summary>
              <p className="mt-2 text-sm text-muted">{f.a[l]}</p>
            </details>
          ))}
          <p className="pt-2 text-sm"><Link className="text-accent underline" href={hrefFor("/contact", l)}>{l === "km" ? "សួរក្រុមលក់សម្រាប់អង្គការធំ" : "Talk to sales for organisations"}</Link></p>
        </div>
      </section>
    </SiteShell>
  );
}