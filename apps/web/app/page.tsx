import Link from "next/link";
import { preload } from "react-dom";
import type { Metadata } from "next";
import { PLANS, PLAN_ORDER, TEMPLATES } from "@kvaos/shared";
import { getLocale } from "@/lib/server/i18n";
import { FAQ, FEATURES, HOME, hrefFor, SITE } from "@/lib/site/copy";
import { pageMeta } from "@/lib/site/seo";
import { JsonLd, SiteShell } from "@/components/site/SiteShell";
import { TemplateCard } from "@/components/site/TemplateCard";

export async function generateMetadata(): Promise<Metadata> {
  const l = await getLocale();
  return pageMeta(l, "/", HOME.title[l], HOME.lead[l]); // the title already starts with the brand name
}

export default async function Home() {
  const l = await getLocale();
  const h = (p: string) => hrefFor(p, l);
  // The hero video's poster is the largest paint: fetch it first.
  preload("/media/sample.jpg", { as: "image", fetchPriority: "high" });
  return (
    <SiteShell l={l} path="/">
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "SoftwareApplication",
          name: SITE.name,
          applicationCategory: "MultimediaApplication",
          operatingSystem: "Web",
          inLanguage: ["km", "en"],
          offers: PLAN_ORDER.map((p) => ({ "@type": "Offer", name: PLANS[p].name.en, price: (PLANS[p].priceCents / 100).toFixed(2), priceCurrency: "USD" })),
        }}
      />
      <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-12 md:grid-cols-2 md:py-20">
        <div className="space-y-6">
          <p className="inline-flex items-center gap-2 rounded-full border border-accent/40 bg-accent/10 px-3 py-1 text-sm font-semibold text-accent">
            <span aria-hidden>✦</span> {HOME.eyebrow[l]}
          </p>
          <h1 className="text-3xl font-bold leading-tight md:text-5xl md:leading-tight">{HOME.title[l]}</h1>
          <p className="text-lg text-muted">{HOME.lead[l]}</p>
          <div className="flex flex-wrap gap-3">
            <Link href="/signup" className="btn btn-primary px-6 py-3 text-base">{HOME.ctaPrimary[l]}</Link>
            <Link href={h("/gallery")} className="btn px-6 py-3 text-base">{HOME.ctaSecondary[l]}</Link>
          </div>
          <p className="text-sm text-muted">{HOME.trust[l]}</p>
        </div>
        <div className="mx-auto w-full max-w-sm">
          <video
            className="aspect-[9/16] w-full rounded-2xl border border-line bg-surface object-cover shadow-2xl"
            src="/media/sample.mp4"
            poster="/media/sample.jpg"
            preload="none"
            controls
            playsInline
            muted
            width={540}
            height={960}
            aria-label={l === "km" ? "វីដេអូគំរូដែលបង្កើតដោយ Davin" : "Sample video made with Davin"}
          />
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl items-center gap-8 px-4 py-12 md:grid-cols-2" aria-labelledby="meet-davin">
        <div className="space-y-4">
          <h2 id="meet-davin" className="text-2xl font-bold md:text-3xl">{HOME.meet.title[l]}</h2>
          <p className="text-muted">{HOME.meet.lead[l]}</p>
          <ul className="space-y-2">
            {HOME.meet.points.map((p, i) => (
              <li key={i} className="flex gap-2"><span aria-hidden className="text-accent">✓</span><span>{p[l]}</span></li>
            ))}
          </ul>
          <Link href={h("/features/davin-agent")} className="inline-block text-sm text-accent underline">{HOME.meet.more[l]}</Link>
        </div>
        {/* A sample conversation (illustration, not live). */}
        <figure className="card space-y-3 p-4" aria-label={l === "km" ? "ឧទាហរណ៍ការសន្ទនាជាមួយ Davin" : "Example conversation with Davin"}>
          <p className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-4 py-2 text-white">{HOME.meet.demoUser[l]}</p>
          <div className="flex max-w-[90%] gap-2">
            <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-accent to-primary text-sm font-bold text-white">D</span>
            <div className="space-y-2 rounded-2xl rounded-bl-sm bg-surface-2 px-4 py-2">
              <p className="text-xs font-semibold text-accent">Davin</p>
              <p>{HOME.meet.demoDavin[l]}</p>
              <span className="inline-block rounded-lg bg-primary/80 px-3 py-1 text-xs font-semibold text-white" aria-hidden>{HOME.meet.demoApprove[l]}</span>
            </div>
          </div>
        </figure>
      </section>

      <section className="border-y border-line bg-surface/50">
        <div className="mx-auto max-w-6xl px-4 py-12">
          <h2 className="mb-8 text-2xl font-bold">{HOME.stepsTitle[l]}</h2>
          <ol className="grid gap-4 md:grid-cols-3">
            {HOME.steps.map((s, i) => (
              <li key={i} className="card space-y-2 p-5">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary font-bold text-white">{l === "km" ? "១២៣"[i] : i + 1}</span>
                <h3 className="font-bold">{s.t[l]}</h3>
                <p className="text-sm text-muted">{s.d[l]}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-12">
        <h2 className="sr-only">{l === "km" ? "មុខងារ" : "Features"}</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {FEATURES.map((f) => (
            <Link key={f.slug} href={h(`/features/${f.slug}`)} className="card space-y-2 p-4 hover:border-accent">
              <span className="text-2xl" aria-hidden>{f.icon}</span>
              <h3 className="font-bold leading-snug">{f.title[l]}</h3>
              <p className="text-sm text-muted">{f.summary[l]}</p>
            </Link>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-12">
        <div className="mb-6 flex items-end justify-between gap-4">
          <h2 className="text-2xl font-bold">{HOME.galleryTitle[l]}</h2>
          <Link href={h("/gallery")} className="text-sm text-accent underline">{l === "km" ? "មើលគំរូទាំងអស់" : "See all templates"}</Link>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {TEMPLATES.slice(0, 3).map((t) => <TemplateCard key={t.id} t={t} l={l} />)}
        </div>
      </section>

      <section className="border-y border-line bg-surface/50">
        <div className="mx-auto max-w-6xl px-4 py-12">
          <h2 className="mb-6 text-2xl font-bold">{HOME.pricingTitle[l]}</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {PLAN_ORDER.map((p) => (
              <div key={p} className={`card space-y-1 p-5 ${p === "pro" ? "border-primary" : ""}`}>
                <p className="font-bold">{PLANS[p].name[l]}</p>
                <p className="text-3xl font-bold">${PLANS[p].priceCents / 100}<span className="text-sm font-normal text-muted">/{l === "km" ? "ខែ" : "mo"}</span></p>
                <p className="text-sm text-muted">{PLANS[p].monthlyCredits.toLocaleString()} {l === "km" ? "ក្រេឌីត/ខែ" : "credits/month"}</p>
              </div>
            ))}
          </div>
          <Link href={h("/pricing")} className="mt-6 inline-block text-sm text-accent underline">{l === "km" ? "ប្រៀបធៀបគម្រោង" : "Compare plans"}</Link>
        </div>
      </section>

      <section className="mx-auto max-w-3xl px-4 py-12">
        <h2 className="mb-6 text-2xl font-bold">{HOME.faqTitle[l]}</h2>
        <div className="space-y-2">
          {FAQ.slice(0, 4).map((f, i) => (
            <details key={i} className="card p-4">
              <summary className="cursor-pointer font-semibold">{f.q[l]}</summary>
              <p className="mt-2 text-sm text-muted">{f.a[l]}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-16">
        <div className="card flex flex-col items-center gap-4 bg-gradient-to-r from-primary/20 to-accent/10 p-8 text-center">
          <p className="text-xl font-bold">{HOME.finalCta[l]}</p>
          <Link href="/signup" className="btn btn-primary px-6 py-3">{HOME.ctaPrimary[l]}</Link>
        </div>
      </section>
    </SiteShell>
  );
}
