import "server-only";
import { cookies, headers } from "next/headers";
import { DEFAULT_LOCALE, MESSAGES, isLocale, translate, type Locale, type MessageKey } from "@kvaos/ui";

/**
 * Public pages get their language from the URL (/en/... → en, otherwise km), set by proxy.ts as `x-kvaos-lang`,
 * so search engines index one language per URL. The app uses the visitor's cookie choice.
 */
export const getLocale = async (): Promise<Locale> => {
  const h = (await headers()).get("x-kvaos-lang");
  if (isLocale(h)) return h;
  const v = (await cookies()).get("lang")?.value;
  return isLocale(v) ? v : DEFAULT_LOCALE;
};

export const getT = async () => {
  const locale = await getLocale();
  return { locale, t: (k: MessageKey) => translate(locale, k) };
};

/** A subset of strings (by key prefix) for client components. */
export const getDict = async (...prefixes: string[]) => {
  const locale = await getLocale();
  const all = MESSAGES[locale];
  return Object.fromEntries(Object.entries(all).filter(([k]) => prefixes.some((p) => k.startsWith(p)))) as Record<string, string>;
};