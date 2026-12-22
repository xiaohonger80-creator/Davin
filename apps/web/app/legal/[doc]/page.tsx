import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getLocale } from "@/lib/server/i18n";
import { readContent } from "@/lib/site/markdown";
import { pageMeta } from "@/lib/site/seo";
import { SiteShell } from "@/components/site/SiteShell";
import { Prose } from "@/components/site/Prose";

const DOCS = ["terms", "privacy", "acceptable-use", "consent", "copyright", "ai-disclosure"];

export async function generateMetadata({ params }: { params: Promise<{ doc: string }> }): Promise<Metadata> {
  const { doc } = await params;
  const l = await getLocale();
  const d = DOCS.includes(doc) ? readContent("legal", doc, l) : null;
  return d ? pageMeta(l, `/legal/${doc}`, `${d.meta.title} — Davin`, d.meta.summary ?? "") : {};
}

export default async function Legal({ params }: { params: Promise<{ doc: string }> }) {
  const { doc } = await params;
  const l = await getLocale();
  const d = DOCS.includes(doc) ? readContent("legal", doc, l) : null;
  if (!d) notFound();
  return (
    <SiteShell l={l} path={`/legal/${doc}`}>
      <article className="mx-auto max-w-3xl space-y-4 px-4 py-12" lang={d.locale}>
        <h1 className="text-3xl font-bold">{d.meta.title}</h1>
        <p className="text-sm text-muted">{l === "km" ? "កែប្រែចុងក្រោយ" : "Last updated"}: <time dateTime={d.meta.updated}>{d.meta.updated}</time></p>
        {d.meta.status === "draft" ? (
          <p role="note" className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm text-warning">
            {l === "km" ? "សេចក្ដីព្រាង៖ ឯកសារនេះត្រូវការការពិនិត្យដោយមេធាវីមុនពេលដាក់ឲ្យប្រើជាផ្លូវការ។" : "Draft: this document must be reviewed by a lawyer before launch."}
          </p>
        ) : null}
        <Prose html={d.html} />
      </article>
    </SiteShell>
  );
}
