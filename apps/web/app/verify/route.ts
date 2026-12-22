import { NextResponse, type NextRequest } from "next/server";
import { consumeEmailToken, createSession } from "@/lib/server/auth";
import { isAdminOnly } from "@/lib/server/surface";

/** Email links land here: verifies the email and, for magic links, signs the user in. */
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  const t = token ? await consumeEmailToken(token) : null;
  if (!t) return NextResponse.redirect(new URL("/login?link=invalid", req.url));
  await createSession(t.userId);
  const dest = isAdminOnly() ? (t.purpose === "verify" ? "/admin?verified=1" : "/admin") : t.purpose === "verify" ? "/app?verified=1" : "/app";
  return NextResponse.redirect(new URL(dest, req.url));
}
