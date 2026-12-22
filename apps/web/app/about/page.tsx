import type { Metadata } from "next";
import { getLocale } from "@/lib/server/i18n";
import { readContent } from "@/lib/site/markdown";
import { pageMeta } from "@/lib/site/seo";
import { SiteShell } from "@/components/site/SiteShell";
import { Prose } from "@/components/site/Prose";

export async function generateMetadata(): Promise<Metadata> {
  const l = await getLocale();
  return pageMeta(l, "/about", l === "km" ? "អំពីយើង — Davin" : "About — Davin", l === "km" ? "ហេតុអ្វីយើងបង្កើតស្ទូឌីយោវីដេអូ AI សម្រាប់ភាសាខ្មែរ។" : "Why we build an AI video studio for Khmer.");
}

export default async function About() {
  const l = await getLocale();
  const d = readContent("pages", "about", l)!;
  return (
    <SiteShell l={l} path="/about">
      <article className="mx-auto max-w-3xl px-4 py-12" lang={d.locale}><Prose html={d.html} /></article>
    </SiteShell>
  );
}
