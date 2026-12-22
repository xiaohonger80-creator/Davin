import { expect, test } from "@playwright/test";
import { api, onboardWithTemplate, signUp, uniqueEmail, verifyEmail } from "./helpers";

/**
 * Done-when #2: an upgrade (Stripe test-mode events, through the same handler as the real webhook) grants
 * ledger credits, unlocks limits and shows the invoice; a downgrade enforces the lower limits.
 */
test("upgrade grants credits + unlocks limits + invoice; downgrade enforces lower limits", async ({ page }) => {
  const email = uniqueEmail("billing");
  await signUp(page, { name: "Billing Owner", email });
  const projectId = await onboardWithTemplate(page);
  await verifyEmail(page, email);
  await page.goto("/app/settings/billing");

  const balance = async () => (await api<{ balance: number }>(page, "/api/usage")).json.balance;
  const setAutonomy = (level: string) => api(page, `/api/projects/${projectId}/davin`, { method: "PATCH", body: { autonomy: level } });

  // Free plan: 300 credits, L3 autonomy and 4K are locked.
  expect(await balance()).toBe(300);
  expect((await setAutonomy("L3")).status).toBe(402);
  expect((await api(page, `/api/projects/${projectId}/renders`, { method: "POST", body: { tier: "uhd" } })).status).toBe(402);

  // Upgrade to Pro (simulated Stripe checkout → subscription → paid invoice).
  await page.getByRole("button", { name: "Simulate pro" }).click();
  await expect.poll(balance, { timeout: 20_000 }).toBe(300 + 12000);
  await page.reload();
  await expect(page.locator("[data-testid=invoices]")).toContainText("$49.00");
  // Pro limits are shown: 4K tiers, 200 projects, 3 seats.
  await expect(page.getByText(/hd_pro, uhd · 60 fps · 200/)).toBeVisible();
  expect((await setAutonomy("L3")).status).toBe(200);

  // Downgrade to Creator: L3 autonomy is locked again; credits already granted stay.
  await page.getByRole("button", { name: "Simulate downgrade → creator" }).click();
  await expect.poll(async () => (await setAutonomy("L3")).status, { timeout: 20_000 }).toBe(402);
  expect((await setAutonomy("L2")).status).toBe(200);
  await page.reload();
  await expect(page.getByText(/draft, social · 60 fps · 25/)).toBeVisible();
  expect(await balance()).toBeGreaterThanOrEqual(12300);

  // The ledger is append-only: every grant shows up as an entry.
  const usage = await api<{ entries: Array<{ kind: string; amount: number }> }>(page, "/api/usage");
  expect(usage.json.entries.some((e) => e.amount === 12000)).toBe(true);
});
