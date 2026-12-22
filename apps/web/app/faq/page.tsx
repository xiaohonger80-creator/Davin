import type { Metadata } from "next";
import { getLocale } from "@/lib/server/i18n";
import { FAQ } from "@/lib/site/copy";
import { pageMeta } from "@/lib/site/seo";
import { JsonLd, SiteShell } from "@/components/site/SiteShell";

export async function generateMetadata(): Promise<Metadata> {
  const l = await getLocale();
  return pageMeta(l, "/faq", l === "km" ? "សំណួរញឹកញាប់ — Davin" : "FAQ — Davin", l === "km" ? "ចម្លើយអំពីក្រេឌីត ការបង់ប្រាក់ សិទ្ធិ និងឯកជនភាព។" : "Answers about credits, payments, rights and privacy.");
}

export default async function Faq() {
  const l = await getLocale();
  return (
    <SiteShell l={l} path="/faq">
      <JsonLd data={{ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: FAQ.map((f) => ({ "@type": "Question", name: f.q[l], acceptedAnswer: { "@type": "Answer", text: f.a[l] } })) }} />
      <section className="mx-auto max-w-3xl space-y-4 px-4 py-12">
        <h1 className="text-3xl font-bold">{l === "km" ? "សំណួរញឹកញាប់" : "Frequently asked questions"}</h1>
        {FAQ.map((f, i) => (
          <details key={i} className="card p-4" open={i === 0}>
            <summary className="cursor-pointer font-semibold">{f.q[l]}</summary>
            <p className="mt-2 text-muted">{f.a[l]}</p>
          </details>
        ))}
      </section>
    </SiteShell>
  );
}
