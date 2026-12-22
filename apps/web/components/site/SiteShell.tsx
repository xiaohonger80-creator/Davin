import Link from "next/link";
import { cookies } from "next/headers";
import { setConsent } from "@/app/actions";
import { getCurrentUser } from "@/lib/server/auth";
import { hrefFor, NAV, SITE, type L } from "@/lib/site/copy";
import { SiteBackground } from "./SiteBackground";

const LEGAL = [
  ["terms", { km: "លក្ខខណ្ឌ", en: "Terms" }],
  ["privacy", { km: "ឯកជនភាព", en: "Privacy" }],
  ["acceptable-use", { km: "ការប្រើប្រាស់សមរម្យ", en: "Acceptable use" }],
  ["consent", { km: "ការយល់ព្រមលើរូបភាពមនុស្ស", en: "Likeness consent" }],
  ["copyright", { km: "សិទ្ធិអ្នកនិពន្ធ", en: "Copyright" }],
  ["ai-disclosure", { km: "ការបង្ហាញ AI", en: "AI disclosure" }],
] as const;

/** Public pages: header, footer, analytics consent. Works without JavaScript. */
export async function SiteShell({ l, path, children }: { l: L; path: string; children: React.ReactNode }) {
  const user = await getCurrentUser();
  const consent = (await cookies()).get("kvaos_consent")?.value;
  const h = (p: string) => hrefFor(p, l);
  return (
    <div className="site-shell relative isolate flex min-h-screen flex-col">
      <SiteBackground />
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-surface focus:p-2">
        {l === "km" ? "រំលងទៅមាតិកា" : "Skip to content"}
      </a>
      <header className="sticky top-0 z-30 border-b border-line bg-bg/90 backdrop-blur">
        <nav className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3" aria-label={l === "km" ? "ម៉ឺនុយ" : "Main"}>
          <Link href={h("/")} className="mr-auto text-base font-bold">
            <span className="bg-gradient-to-r from-accent via-primary to-pink-400 bg-clip-text text-transparent">{SITE.name}</span>
          </Link>
          <div className="hidden items-center gap-4 text-sm md:flex">
            {NAV.map((n) => (
              <Link key={n.path} href={h(n.path)} className="text-muted hover:text-ink">{n.label[l]}</Link>
            ))}
          </div>
          <Link href={hrefFor(path, l === "km" ? "en" : "km")} hrefLang={l === "km" ? "en" : "km"} className="btn px-3 py-1 text-sm" lang={l === "km" ? "en" : "km"}>
            {l === "km" ? "English" : "ខ្មែរ"}
          </Link>
          {user ? (
            <Link href="/app" className="btn btn-primary px-3 py-1 text-sm">{l === "km" ? "បើកកម្មវិធី" : "Open app"}</Link>
          ) : (
            <>
              <Link href="/login" className="hidden text-sm text-muted hover:text-ink sm:inline">{l === "km" ? "ចូល" : "Log in"}</Link>
              <Link href="/signup" className="btn btn-primary px-3 py-1 text-sm">{l === "km" ? "ចុះឈ្មោះ" : "Sign up"}</Link>
            </>
          )}
        </nav>
        <div className="flex gap-4 overflow-x-auto px-4 pb-2 text-sm md:hidden">
          {NAV.map((n) => (
            <Link key={n.path} href={h(n.path)} className="shrink-0 text-muted">{n.label[l]}</Link>
          ))}
        </div>
      </header>
      <main id="main" className="flex-1">{children}</main>
      <footer className="border-t border-line bg-surface">
        <div className="mx-auto grid max-w-6xl gap-6 px-4 py-8 text-sm sm:grid-cols-3">
          <div className="space-y-2">
            <p className="font-bold">{SITE.name}</p>
            <p className="text-muted">{l === "km" ? "ស្ទូឌីយោវីដេអូ AI ដែលនិយាយខ្មែរ។" : "The AI video studio that speaks Khmer."}</p>
          </div>
          <ul className="space-y-1">
            {[["/about", { km: "អំពីយើង", en: "About" }], ["/faq", { km: "សំណួរញឹកញាប់", en: "FAQ" }], ["/contact", { km: "ទំនាក់ទំនង", en: "Contact" }], ["/docs", { km: "ឯកសារ API", en: "API docs" }]].map(([p, lab]) => (
              <li key={p as string}><Link className="text-muted hover:text-ink" href={h(p as string)}>{(lab as { km: string; en: string })[l]}</Link></li>
            ))}
          </ul>
          <ul className="space-y-1">
            {LEGAL.map(([slug, lab]) => (
              <li key={slug}><Link className="text-muted hover:text-ink" href={h(`/legal/${slug}`)}>{lab[l]}</Link></li>
            ))}
          </ul>
        </div>
        <p className="pb-6 text-center text-xs text-muted">© {new Date().getFullYear()} {SITE.name}</p>
      </footer>
      {consent ? null : (
        <form action={setConsent} className="fixed inset-x-2 bottom-2 z-40 mx-auto flex max-w-xl flex-wrap items-center gap-2 rounded-xl border border-line bg-surface p-3 text-sm shadow-lg" aria-label="Cookies">
          <input type="hidden" name="back" value={h(path)} />
          <p className="min-w-0 flex-1 text-muted">
            {l === "km" ? "យើងប្រើខូគីចាំបាច់សម្រាប់ចូលគណនី។ តើអនុញ្ញាតការវិភាគអនាមិកដើម្បីកែលម្អសេវាទេ?" : "We use essential cookies for sign-in. May we also use anonymous analytics to improve the service?"}{" "}
            <Link className="underline" href={h("/legal/privacy")}>{l === "km" ? "ព័ត៌មានបន្ថែម" : "Details"}</Link>
          </p>
          <button name="consent" value="no" className="btn px-3 py-1">{l === "km" ? "ទេ" : "No thanks"}</button>
          <button name="consent" value="yes" className="btn btn-primary px-3 py-1">{l === "km" ? "យល់ព្រម" : "Allow"}</button>
        </form>
      )}
    </div>
  );
}

export const JsonLd = ({ data }: { data: unknown }) => (
  // JSON is escaped so a "</script>" inside a string cannot close the tag.
  <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />
);
