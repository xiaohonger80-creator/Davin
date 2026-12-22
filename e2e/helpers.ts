import { createHmac } from "node:crypto";
import { expect, type Page } from "@playwright/test";

/** A fresh address per run so tests never collide with older data. */
export const uniqueEmail = (who: string) => `${who}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@kvaos.test`;
export const PASSWORD = "e2e-pass-12345";

/** Sign up through the real form. Lands on onboarding (or /invite when an invite token is passed). */
export const signUp = async (page: Page, o: { name: string; email: string; path?: string }) => {
  await page.goto(o.path ?? "/signup");
  await page.locator('input[name="name"]').fill(o.name);
  await page.locator('input[name="email"]').fill(o.email);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('input[name="terms"]').check();
  await page.locator('form:has(input[name="terms"]) button').click();
  await page.waitForURL((u) => !u.pathname.startsWith("/signup"));
};

/** Open the newest dev-mailbox link sent to this address whose URL contains `kind` (verify / invite). */
export const mailLink = async (page: Page, email: string, kind: string) => {
  for (let i = 0; i < 20; i++) {
    await page.goto("/dev/mailbox");
    const link = page.locator("li", { hasText: email }).locator(`a[href*="${kind}"]`).first();
    if (await link.count()) return (await link.getAttribute("href"))!;
    await page.waitForTimeout(500);
  }
  throw new Error(`No ${kind} mail for ${email}`);
};

export const verifyEmail = async (page: Page, email: string) => {
  const href = await mailLink(page, email, "verify");
  await page.goto(href);
};

/** Same-origin JSON call with the page's session cookie (passes the CSRF origin check like the real UI). */
export const api = async <T = Record<string, unknown>>(page: Page, path: string, init: { method?: string; body?: unknown } = {}) =>
  page.evaluate(
    async ({ path, init }) => {
      const r = await fetch(path, { method: init.method ?? "GET", headers: init.body ? { "content-type": "application/json" } : {}, body: init.body ? JSON.stringify(init.body) : undefined });
      const text = await r.text();
      let json: unknown = null;
      try { json = JSON.parse(text); } catch { json = { text }; }
      return { status: r.status, json };
    },
    { path, init },
  ) as Promise<{ status: number; json: T }>;

/** Finish onboarding quickly: step 1 form, then the first template on step 3. Returns the new project id. */
export const onboardWithTemplate = async (page: Page, o: { useCase?: string; brand?: string } = {}) => {
  await expect(page).toHaveURL(/\/onboarding/);
  await page.locator(`input[name="useCase"][value="${o.useCase ?? "business"}"]`).check();
  await page.locator('form:has(input[name="useCase"]) button').click();
  await page.waitForURL(/step=3/);
  const first = page.locator('form:has(input[name="template"])').first();
  if (o.brand) await first.locator('input[name="brand"]').fill(o.brand);
  await first.locator("button").click();
  await page.waitForURL(/\/app\/p\/[^/?]+/);
  return new URL(page.url()).pathname.split("/")[3]!;
};

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits) from a base32 secret — what an authenticator app computes. */
export const totp = (base32: string, at = Date.now()) => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of base32.replace(/[\s=]/g, "").toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
};

/** Queue a free draft render and wait until it finishes. Returns the render id. */
export const renderDraft = async (page: Page, projectId: string, deadline = Date.now() + 8 * 60_000) => {
  const start = await api<{ id?: string; error?: string }>(page, `/api/projects/${projectId}/renders`, { method: "POST", body: { tier: "draft" } });
  expect(start.status, JSON.stringify(start.json)).toBe(202);
  while (Date.now() < deadline) {
    const r = await api<{ renders: Array<{ id: string; status: string; error?: string | null }> }>(page, `/api/projects/${projectId}/renders`);
    const mine = r.json.renders.find((x) => x.id === start.json.id);
    if (mine?.status === "failed") throw new Error(`Render failed: ${mine.error}`);
    if (mine?.status === "done") return start.json.id!;
    await page.waitForTimeout(2000);
  }
  throw new Error("Render did not finish in time");
};