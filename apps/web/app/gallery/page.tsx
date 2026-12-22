import type { Metadata } from "next";
import { TEMPLATES } from "@kvaos/shared";
import { getLocale } from "@/lib/server/i18n";
import { pageMeta } from "@/lib/site/seo";
import { JsonLd, SiteShell } from "@/components/site/SiteShell";
import { TemplateCard } from "@/components/site/TemplateCard";

const T = { km: "គំរូវីដេអូឥតគិតថ្លៃ", en: "Free video templates" };
const D = { km: "គំរូវីដេអូខ្មែរសម្រាប់ហាង មេរៀន ម៉ឺនុយ កម្មវិធី និងបណ្ដាញសង្គម — កែ និងបញ្ចេញបានភ្លាមៗ។", en: "Khmer video templates for shops, lessons, menus, events and social media — edit and render right away." };

export async function generateMetadata(): Promise<Metadata> {
  const l = await getLocale();
  return pageMeta(l, "/gallery", `${T[l]} — Davin`, D[l]);
}

export default async function Gallery() {
  const l = await getLocale();
  return (
    <SiteShell l={l} path="/gallery">
      <JsonLd data={{ "@context": "https://schema.org", "@type": "ItemList", itemListElement: TEMPLATES.map((t, i) => ({ "@type": "ListItem", position: i + 1, name: t.title[l] })) }} />
      <section className="mx-auto max-w-6xl space-y-8 px-4 py-12">
        <header className="space-y-2">
          <h1 className="text-3xl font-bold">{T[l]}</h1>
          <p className="text-muted">{D[l]}</p>
        </header>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {TEMPLATES.map((t) => <TemplateCard key={t.id} t={t} l={l} level={2} />)}
        </div>
      </section>
    </SiteShell>
  );
}