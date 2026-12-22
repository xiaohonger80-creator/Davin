import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getLocale } from "@/lib/server/i18n";
import { FEATURES, hrefFor } from "@/lib/site/copy";
import { pageMeta } from "@/lib/site/seo";
import { SiteShell } from "@/components/site/SiteShell";


export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const f = FEATURES.find((x) => x.slug === slug);
  const l = await getLocale();
  return f ? pageMeta(l, `/features/${slug}`, `${f.title[l]} — Davin`, f.summary[l]) : {};
}

export default async function Feature({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const f = FEATURES.find((x) => x.slug === slug);
  if (!f) notFound();
  const l = await getLocale();
  return (
    <SiteShell l={l} path={`/features/${slug}`}>
      <section className="mx-auto grid max-w-6xl gap-8 px-4 py-12 md:grid-cols-[220px_1fr]">
        <nav aria-label={l === "km" ? "មុខងារ" : "Features"} className="space-y-1 text-sm">
          {FEATURES.map((x) => (
            <Link key={x.slug} href={hrefFor(`/features/${x.slug}`, l)} aria-current={x.slug === slug ? "page" : undefined} className={`block rounded-lg px-3 py-2 ${x.slug === slug ? "bg-surface-2 font-semibold" : "text-muted hover:text-ink"}`}>
              {x.icon} {x.title[l]}
            </Link>
          ))}
        </nav>
        <article className="space-y-6">
          <span className="text-4xl" aria-hidden>{f.icon}</span>
          <h1 className="text-3xl font-bold">{f.title[l]}</h1>
          <p className="text-lg text-muted">{f.summary[l]}</p>
          <ul className="space-y-2">
            {f.points.map((p, i) => <li key={i} className="card p-4">✓ {p[l]}</li>)}
          </ul>
          <Link href="/signup" className="btn btn-primary px-6 py-3">{l === "km" ? "សាកល្បងឥតគិតថ្លៃ" : "Try it free"}</Link>
        </article>
      </section>
    </SiteShell>
  );
}