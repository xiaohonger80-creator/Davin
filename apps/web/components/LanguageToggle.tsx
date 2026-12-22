import { setLanguage } from "@/app/actions";

/** Server-rendered language switch (works without JavaScript). */
export function LanguageToggle({ locale, back }: { locale: "km" | "en"; back: string }) {
  const other = locale === "km" ? "en" : "km";
  return (
    <form action={setLanguage}>
      <input type="hidden" name="lang" value={other} />
      <input type="hidden" name="back" value={back} />
      <button className="btn px-3 py-1 text-sm" aria-label={other === "en" ? "Switch to English" : "ប្ដូរទៅភាសាខ្មែរ"}>
        {other === "en" ? "English" : "ខ្មែរ"}
      </button>
    </form>
  );
}
