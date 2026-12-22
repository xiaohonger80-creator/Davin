import type { MetadataRoute } from "next";
import { FEATURES, hrefFor, SITE } from "@/lib/site/copy";
import { listContent } from "@/lib/site/markdown";

/** Every public page in Khmer (/...) and English (/en/...), with hreflang alternates. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = SITE.url();
  const paths = [
    "/", "/pricing", "/gallery", "/blog", "/docs", "/faq", "/about", "/contact",
    ...FEATURES.map((f) => `/features/${f.slug}`),
    ...listContent("blog", "en").map((p) => `/blog/${p.slug}`),
    ...["terms", "privacy", "acceptable-use", "consent", "copyright", "ai-disclosure"].map((d) => `/legal/${d}`),
  ];
  return paths.flatMap((p) =>
    (["km", "en"] as const).map((l) => ({
      url: `${base}${hrefFor(p, l)}`,
      changeFrequency: p.startsWith("/blog/") || p.startsWith("/legal/") ? ("monthly" as const) : ("weekly" as const),
      priority: p === "/" ? 1 : p === "/pricing" || p === "/gallery" ? 0.8 : 0.5,
      alternates: { languages: { km: `${base}${hrefFor(p, "km")}`, en: `${base}${hrefFor(p, "en")}` } },
    })),
  );
}