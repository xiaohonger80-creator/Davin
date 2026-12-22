import Link from "next/link";

const ITEMS = [
  ["usage", "/app/settings/usage", "ការប្រើប្រាស់", "Usage"],
  ["billing", "/app/settings/billing", "ការបង់ប្រាក់", "Billing"],
  ["members", "/app/settings/members", "ក្រុម", "Team"],
  ["account", "/app/settings/account", "គន្លឹះ API", "API keys"],
  ["security", "/app/settings/security", "សុវត្ថិភាព និងទិន្នន័យ", "Security & data"],
] as const;

export function SettingsNav({ active, l }: { active: (typeof ITEMS)[number][0]; l: "km" | "en" }) {
  return (
    <nav aria-label={l === "km" ? "ការកំណត់" : "Settings"} className="flex gap-1 overflow-x-auto border-b border-line pb-2 text-sm">
      {ITEMS.map(([id, href, km, en]) => (
        <Link key={id} href={href} aria-current={id === active ? "page" : undefined} className={`shrink-0 rounded-lg px-3 py-1.5 ${id === active ? "bg-surface-2 font-semibold" : "text-muted hover:text-ink"}`}>
          {l === "km" ? km : en}
        </Link>
      ))}
    </nav>
  );
}
