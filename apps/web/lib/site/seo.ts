import type { Metadata } from "next";
import { hrefFor, SITE, type L } from "./copy";

/** Title, description, canonical and hreflang alternates for a public page. */
export const pageMeta = (l: L, path: string, title: string, description: string, extra: Partial<Metadata> = {}): Metadata => ({
  metadataBase: new URL(SITE.url()),
  title,
  description,
  alternates: {
    canonical: hrefFor(path, l),
    languages: { km: hrefFor(path, "km"), en: hrefFor(path, "en"), "x-default": hrefFor(path, "km") },
  },
  openGraph: { title, description, url: hrefFor(path, l), siteName: SITE.name, locale: l === "km" ? "km_KH" : "en_US", type: "website" },
  twitter: { card: "summary_large_image", title, description },
  ...extra,
});
