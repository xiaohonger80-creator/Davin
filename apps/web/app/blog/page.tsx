import Link from "next/link";
import type { Metadata } from "next";
import { getLocale } from "@/lib/server/i18n";
import { hrefFor } from "@/lib/site/copy";
import { listContent } from "@/lib/site/markdown";
import { pageMeta } from "@/lib/site/seo";
import { SiteShell } from "@/components/site/SiteShell";

const T = { km: "ប្លុក", en: "Blog" };
const D = { km: "គន្លឹះបង្កើតវីដេអូខ្មែរ ព័ត៌មានថ្មីៗ និងរឿងរ៉ាវពីអ្នកប្រើប្រាស់។", en: "Khmer video tips, product news and customer stories." };

export async function generateMetadata(): Promise<Metadata> {
  const l = await getLocale();
  return pageMeta(l, "/blog", `${T[l]} — Davin`, D[l]);
}

export default async function Blog() {
  const l = await getLocale();
  const posts = listContent("blog", l);
  return (
    <SiteShell l={l} path="/blog">
      <section className="mx-auto max-w-3xl space-y-8 px-4 py-12">
        <header className="space-y-2">
          <h1 className="text-3xl font-bold">{T[l]}</h1>
          <p className="text-muted">{D[l]}</p>
        </header>
        <ul className="space-y-4">
          {posts.map((p) => (
            <li key={p.slug} className="card p-5">
              <Link href={hrefFor(`/blog/${p.slug}`, l)} className="block space-y-1">
                <h2 className="text-xl font-bold hover:text-accent">{p.meta.title}</h2>
                <p className="text-sm text-muted"><time dateTime={p.meta.date}>{p.meta.date}</time> · {p.meta.summary}</p>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </SiteShell>
  );
}
