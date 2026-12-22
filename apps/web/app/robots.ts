import type { MetadataRoute } from "next";
import { SITE } from "@/lib/site/copy";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/app", "/admin", "/api", "/dev", "/review", "/invite", "/onboarding", "/start", "/mcp"] }],
    sitemap: `${SITE.url()}/sitemap.xml`,
  };
}