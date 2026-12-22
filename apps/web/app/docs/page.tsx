import type { Metadata } from "next";
import { getLocale } from "@/lib/server/i18n";
import { readContent } from "@/lib/site/markdown";
import { pageMeta } from "@/lib/site/seo";
import { SiteShell } from "@/components/site/SiteShell";
import { Prose } from "@/components/site/Prose";

export async function generateMetadata(): Promise<Metadata> {
  const l = await getLocale();
  return pageMeta(l, "/docs", l === "km" ? "ឯកសារ — Davin" : "Docs — Davin", l === "km" ? "ការណែនាំ និងឯកសារ API/MCP" : "Guides and the API/MCP reference");
}

export default async function Docs() {
  const l = await getLocale();
  const d = readContent("docs", "index", l)!;
  return (
    <SiteShell l={l} path="/docs">
      <section className="mx-auto grid max-w-6xl gap-8 px-4 py-12 md:grid-cols-[220px_1fr]">
        <nav aria-label={l === "km" ? "មាតិកា" : "Contents"} className="space-y-1 text-sm md:sticky md:top-20 md:self-start">
          {d.toc.filter((t) => t.level === 2).map((t) => <a key={t.id} href={`#${t.id}`} className="block rounded px-2 py-1 text-muted hover:text-ink">{t.text}</a>)}
        </nav>
        <article lang={d.locale}><Prose html={d.html} /></article>
      </section>
    </SiteShell>
  );
}
