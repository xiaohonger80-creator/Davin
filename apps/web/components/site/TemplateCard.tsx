import type { TemplateSpec } from "@kvaos/shared";
import type { L } from "@/lib/site/copy";

const ASPECT: Record<TemplateSpec["aspect"], string> = { "9:16": "aspect-[9/16]", "16:9": "aspect-video", "1:1": "aspect-square" };

/** Static preview (CSS only, no media download) + "Use this template" (works signed in or out). */
export function TemplateCard({ t, l, level = 3 }: { t: TemplateSpec; l: L; level?: 2 | 3 }) {
  const H = level === 2 ? "h2" : "h3";
  const [a, b, c] = t.palette;
  return (
    <article className="card flex flex-col overflow-hidden">
      <div className="flex h-56 items-center justify-center bg-bg p-3">
        <div
          className={`${ASPECT[t.aspect]} flex h-full max-w-full flex-col items-center justify-center gap-2 rounded-lg p-3 text-center shadow-lg`}
          style={{ background: `linear-gradient(150deg, ${a}, ${b})` }}
          aria-hidden
        >
          <span className="text-lg font-bold leading-snug text-white" lang="km">{t.title.km}</span>
          <span className="h-1 w-10 rounded" style={{ background: c }} />
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-center justify-between gap-2">
          <H className="font-bold">{t.title[l]}</H>
          <span className="rounded bg-surface-2 px-2 py-0.5 text-xs text-muted">{t.aspect} · {t.durationSec}s</span>
        </div>
        <p className="flex-1 text-sm text-muted">{t.description[l]}</p>
        <a href={`/start?template=${t.id}`} className="btn btn-primary mt-1 w-full">{l === "km" ? "ប្រើគំរូនេះ" : "Use this template"}</a>
      </div>
    </article>
  );
}
