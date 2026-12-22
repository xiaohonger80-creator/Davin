import { createHmac } from "node:crypto";
import { safeEqual } from "./crypto";

/**
 * Minimal Stripe REST client (no SDK): Checkout, Customer Portal, customers, and webhook signature checks.
 * Keys: STRIPE_SECRET_KEY (sk_test_… first), STRIPE_WEBHOOK_SECRET (whsec_…), and one Price id per plan/top-up:
 * STRIPE_PRICE_CREATOR, STRIPE_PRICE_PRO, STRIPE_PRICE_STUDIO, STRIPE_PRICE_TOPUP_1K, _5K, _20K.
 */
export const stripeConfigured = () => !!process.env.STRIPE_SECRET_KEY;
export const stripeTestMode = () => (process.env.STRIPE_SECRET_KEY ?? "").startsWith("sk_test_");

/** Stripe's form encoding: nested objects and arrays as a[b][0]=c. */
export const formEncode = (obj: Record<string, unknown>, prefix = ""): string[] =>
  Object.entries(obj).flatMap(([k, v]) => {
    const name = prefix ? `${prefix}[${k}]` : k;
    if (v === undefined || v === null) return [];
    if (Array.isArray(v)) return v.flatMap((item, i) => (typeof item === "object" && item ? formEncode(item as Record<string, unknown>, `${name}[${i}]`) : [`${encodeURIComponent(`${name}[${i}]`)}=${encodeURIComponent(String(item))}`]));
    if (typeof v === "object") return formEncode(v as Record<string, unknown>, name);
    return [`${encodeURIComponent(name)}=${encodeURIComponent(String(v))}`];
  });

export const stripeApi = async <T = Record<string, unknown>>(path: string, body?: Record<string, unknown>, opts: { idempotencyKey?: string; fetchImpl?: typeof fetch; method?: "GET" | "POST" } = {}): Promise<T> => {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("Stripe is not connected (STRIPE_SECRET_KEY missing)");
  const r = await (opts.fetchImpl ?? fetch)(`https://api.stripe.com/v1/${path}`, {
    method: opts.method ?? (body ? "POST" : "GET"),
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Stripe-Version": "2024-06-20",
      ...(opts.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : {}),
    },
    body: body ? formEncode(body).join("&") : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await r.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!r.ok) throw new Error(`Stripe ${r.status}: ${json.error?.message ?? "request failed"}`);
  return json;
};

/** Header `Stripe-Signature: t=…,v1=…`: HMAC-SHA256 of `${t}.${rawBody}`; refuses events older than 5 minutes. */
export const verifyStripeSignature = (rawBody: string, header: string | null, secret: string, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)) => {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]).filter((x) => x.length === 2).map(([k, v]) => [k.trim(), v.trim()]).filter(([k]) => k !== "v1"));
  const v1s = header.split(",").map((p) => p.trim()).filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || !v1s.length) return false;
  if (Math.abs(nowSec - t) > toleranceSec) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  return v1s.some((v) => safeEqual(v, expected));
};

/** For tests and the local webhook simulator: build a valid signature header. */
export const signStripePayload = (rawBody: string, secret: string, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex")}`;
