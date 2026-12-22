import type { Metadata } from "next";
import { getLocale } from "@/lib/server/i18n";
import { pageMeta } from "@/lib/site/seo";
import { SiteShell } from "@/components/site/SiteShell";
import { ContactForm } from "@/components/site/ContactForm";

export async function generateMetadata(): Promise<Metadata> {
  const l = await getLocale();
  return pageMeta(l, "/contact", l === "km" ? "ទំនាក់ទំនង — Davin" : "Contact — Davin", l === "km" ? "សួរសំណួរ ការលក់ ជំនួយ ឬបញ្ហាច្បាប់។" : "Questions, sales, support or legal requests.");
}

export default async function Contact() {
  const l = await getLocale();
  return (
    <SiteShell l={l} path="/contact">
      <section className="mx-auto max-w-xl space-y-6 px-4 py-12">
        <h1 className="text-3xl font-bold">{l === "km" ? "ទំនាក់ទំនងយើង" : "Contact us"}</h1>
        <p className="text-muted">{l === "km" ? "យើងឆ្លើយតបក្នុងរយៈពេល ១–២ ថ្ងៃធ្វើការ។ សម្រាប់ការរាយការណ៍មាតិកាបំពាន សូមប្រើប៊ូតុង «រាយការណ៍» នៅលើទំព័រវីដេអូ។" : "We reply within 1–2 working days. To report abusive content, use the Report button on the video page."}</p>
        <ContactForm l={l} />
      </section>
    </SiteShell>
  );
}
