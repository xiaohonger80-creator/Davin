import { redirect } from "next/navigation";
import { TEMPLATES, type TemplateCategory } from "@kvaos/shared";
import { finishOnboarding, startTemplate } from "@/app/actions";
import { requireUser } from "@/lib/server/auth";
import { getLocale } from "@/lib/server/i18n";
import { db, eq, tables } from "@/lib/server/db";
import { OnboardingProfile } from "@/components/OnboardingProfile";

export const dynamic = "force-dynamic";
export const metadata = { title: "Welcome — Davin", robots: { index: false } };

const SUGGEST: Record<string, TemplateCategory[]> = {
  business: ["business", "food", "social"],
  creator: ["social", "business", "event"],
  teacher: ["education", "social"],
  farmer: ["agriculture", "business"],
  ngo: ["agriculture", "education", "event"],
  agency: ["business", "social", "event"],
  other: ["social", "business", "education"],
};

/**
 * Three short steps, all usable on a phone: 1) language + what you make, 2) brand (optional),
 * 3) pick a free template → the studio opens with the guided first render.
 */
export default async function Onboarding({ searchParams }: { searchParams: Promise<{ step?: string; template?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const l = await getLocale();
  const k = (km: string, en: string) => (l === "km" ? km : en);
  const step = sp.step === "3" ? 3 : 1;
  // Came from "Use this template" on the public site: skip straight to step 3 with that template first.
  const preferred = TEMPLATES.find((t) => t.id === sp.template);
  const [u] = await (await db()).select({ useCase: tables.users.useCase }).from(tables.users).where(eq(tables.users.id, user.id));
  if (user.onboarded && !preferred && step !== 3) redirect("/app");
  const cats = SUGGEST[u?.useCase ?? "other"] ?? SUGGEST.other!;
  const ordered = [
    ...(preferred ? [preferred] : []),
    ...TEMPLATES.filter((t) => t !== preferred && cats.includes(t.category)),
    ...TEMPLATES.filter((t) => t !== preferred && !cats.includes(t.category)),
  ];
  return (
    <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-8">
      <ol className="flex gap-2 text-xs" aria-label={k("ជំហាន", "Steps")}>
        {[k("អំពីអ្នក", "About you"), k("ម៉ាក", "Brand"), k("វីដេអូដំបូង", "First video")].map((s, i) => {
          const active = step === 3 ? i === 2 : i < 2;
          return <li key={s} className={`flex-1 rounded-full px-3 py-1 text-center ${active ? "bg-primary text-white" : "bg-surface-2 text-muted"}`}>{i + 1}. {s}</li>;
        })}
      </ol>
      {step === 1 && !preferred ? (
        <>
          <header className="space-y-1">
            <h1 className="text-2xl font-bold">{k(`សូមស្វាគមន៍មកកាន់ Davin, ${user.name}! 👋`, `Welcome to Davin, ${user.name}! 👋`)}</h1>
            <p className="text-muted">{k("ខ្ញុំឈ្មោះ Davin ជាជំនួយការ AI ផលិតវីដេអូរបស់អ្នក។ ឆ្លើយសំណួរខ្លីៗ ដើម្បីឲ្យខ្ញុំណែនាំគំរូដែលសមស្រប។", "I'm Davin, your AI video producer. Answer two quick questions so I can suggest the right templates.")}</p>
          </header>
          <OnboardingProfile l={l} />
        </>
      ) : (
        <>
          <header className="space-y-1">
            <h1 className="text-2xl font-bold">{k("ជ្រើសគំរូសម្រាប់វីដេអូដំបូង", "Pick a template for your first video")}</h1>
            <p className="text-muted">{k("ឥតគិតថ្លៃ៖ គំរូ និងការបញ្ចេញសេចក្ដីព្រាងមិនចំណាយក្រេឌីតទេ។", "Free: templates and draft renders cost no credits.")}</p>
          </header>
          <ul className="grid gap-3 sm:grid-cols-2">
            {ordered.map((t) => (
              <li key={t.id} className="card flex flex-col gap-2 p-4">
                <div className="flex items-center gap-3">
                  <span className="h-12 w-12 shrink-0 rounded-lg" style={{ background: `linear-gradient(150deg, ${t.palette[0]}, ${t.palette[1]})` }} aria-hidden />
                  <div className="min-w-0">
                    <p className="font-bold">{t.title[l]}</p>
                    <p className="text-xs text-muted">{t.aspect} · {t.durationSec}s</p>
                  </div>
                </div>
                <p className="flex-1 text-sm text-muted">{t.description[l]}</p>
                <form action={startTemplate} className="flex gap-2">
                  <input type="hidden" name="template" value={t.id} />
                  <input type="hidden" name="guided" value="1" />
                  <input name="brand" className="input flex-1" maxLength={80} placeholder={k("ឈ្មោះហាង/ម៉ាក (ស្រេចចិត្ត)", "Shop/brand name (optional)")} aria-label={k("ឈ្មោះម៉ាក", "Brand name")} />
                  <button className="btn btn-primary">{k("ប្រើ", "Use")}</button>
                </form>
              </li>
            ))}
          </ul>
          <form action={finishOnboarding}>
            <input type="hidden" name="next" value="/app" />
            <button className="text-sm text-muted underline">{k("រំលង ហើយចាប់ផ្ដើមពីគម្រោងទទេ", "Skip and start from a blank project")}</button>
          </form>
        </>
      )}
    </main>
  );
}
