import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getLocale } from "@/lib/server/i18n";
import { SITE } from "@/lib/site/copy";
import { readContent } from "@/lib/site/markdown";
import { pageMeta } from "@/lib/site/seo";
import { JsonLd, SiteShell } from "@/components/site/SiteShell";
import { Prose } from "@/components/site/Prose";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const l = await getLocale();
  const p = readContent("blog", slug, l);
  return p ? pageMeta(l, `/blog/${slug}`, `${p.meta.title} — ${SITE.name}`, p.meta.summary ?? "") : {};
}

export default async function Post({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const l = await getLocale();
  const p = readContent("blog", slug, l);
  if (!p) notFound();
  return (
    <SiteShell l={l} path={`/blog/${slug}`}>
      <JsonLd data={{ "@context": "https://schema.org", "@type": "BlogPosting", headline: p.meta.title, datePublished: p.meta.date, inLanguage: p.locale, author: { "@type": "Organization", name: SITE.name } }} />
      <article className="mx-auto max-w-3xl space-y-4 px-4 py-12" lang={p.locale}>
        <p className="text-sm text-muted"><time dateTime={p.meta.date}>{p.meta.date}</time></p>
        <h1 className="text-3xl font-bold">{p.meta.title}</h1>
        {p.fallback ? <p className="text-sm text-warning">{l === "km" ? "អត្ថបទនេះមានតែភាសាអង់គ្លេស។" : "This post is only available in Khmer."}</p> : null}
        <Prose html={p.html} />
      </article>
    </SiteShell>
  );
}
