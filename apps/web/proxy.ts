import { NextResponse, type NextRequest } from "next/server";

/**
 * Runs before every page and API request:
 * 1. CSRF (defence in depth next to SameSite=Lax cookies): a state-changing request from another site is refused.
 *    Server Actions have their own origin check in Next.js. Stripe webhooks and the MCP endpoint authenticate
 *    with signatures/keys instead of cookies.
 * 2. Public site languages: /en/... serves the same page in English (Khmer is the default at /...). The language
 *    reaches the page as the `x-kvaos-lang` request header.
 */
const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const CSRF_EXEMPT = [/^\/api\/billing\/webhook$/, /^\/mcp$/];
const ADMIN_ONLY_PATHS = /^\/(?:en\/)?(?:admin|api\/admin)(?:\/|$)/i;
const ADMIN_SURFACE_ALLOWED = /^\/(?:admin|api\/admin|login|signup|verify|dev\/mailbox|legal|api\/health|api\/metrics|icon\.svg|robots\.txt|opengraph-image)(?:\/|$)/i;

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const surface = (process.env.KVAOS_SURFACE ?? "all").trim().toLowerCase();

  if (surface === "web" && ADMIN_ONLY_PATHS.test(pathname)) {
    return new NextResponse("Not found", { status: 404 });
  }
  if (surface === "admin") {
    if (pathname === "/") return NextResponse.redirect(new URL("/admin", req.url));
    if (!ADMIN_SURFACE_ALLOWED.test(pathname)) {
      return new NextResponse("Not found", { status: 404 });
    }
  }

  if (UNSAFE.has(req.method) && pathname.startsWith("/api/") && !CSRF_EXEMPT.some((r) => r.test(pathname))) {
    const origin = req.headers.get("origin");
    const site = req.headers.get("sec-fetch-site");
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    let bad = site === "cross-site";
    if (origin && host) {
      try {
        bad ||= new URL(origin).host !== host;
      } catch {
        bad = true;
      }
    }
    if (bad) return NextResponse.json({ error: "Cross-site request refused" }, { status: 403 });
  }

  if (pathname === "/en" || pathname.startsWith("/en/")) {
    const url = req.nextUrl.clone();
    url.pathname = pathname.slice(3) || "/";
    const headers = new Headers(req.headers);
    headers.set("x-kvaos-lang", "en");
    return NextResponse.rewrite(url, { request: { headers } });
  }
  // Public marketing pages at /... are Khmer, whatever the visitor's cookie says (English lives at /en/...).
  if (PUBLIC.test(pathname)) {
    const headers = new Headers(req.headers);
    headers.set("x-kvaos-lang", "km");
    return NextResponse.next({ request: { headers } });
  }
  // Never trust a language header sent by the client itself.
  if (req.headers.has("x-kvaos-lang")) {
    const headers = new Headers(req.headers);
    headers.delete("x-kvaos-lang");
    return NextResponse.next({ request: { headers } });
  }
  return NextResponse.next();
}

const PUBLIC = /^\/(?:$|pricing|gallery|features|blog|docs|faq|about|contact|legal)(?:\/|$)/;

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|media/|fonts/).*)"],
};
