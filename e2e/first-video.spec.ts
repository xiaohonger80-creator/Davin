import { expect, test } from "@playwright/test";
import { onboardWithTemplate, renderDraft, signUp, uniqueEmail, verifyEmail } from "./helpers";

/**
 * Done-when #1: a phone user reads the Khmer landing page, signs up, onboards and gets a first video
 * in under 10 minutes.
 */
test("phone: Khmer landing → sign up → onboarding → template → first video in < 10 min", async ({ page }) => {
  const started = Date.now();

  // Khmer landing page, readable on a phone.
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "km");
  await expect(page.locator("h1")).toContainText("វីដេអូខ្មែរ");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "no sideways scrolling on a phone").toBeLessThanOrEqual(1);

  // Sign up (Free plan, no card).
  const email = uniqueEmail("phone");
  await signUp(page, { name: "សុខា", email });
  const projectId = await onboardWithTemplate(page, { brand: "ហាងសុខា" });
  await expect(page.getByText(/គម្រោងរបស់អ្នករួចរាល់|Your project is ready/)).toBeVisible();

  // Verify the email from the dev mailbox, then render a free draft.
  await verifyEmail(page, email);
  await page.goto(`/app/p/${projectId}`);
  const renderId = await renderDraft(page, projectId, started + 10 * 60_000);

  // The finished video plays from the file route.
  const file = await page.request.get(`/api/renders/${renderId}/file`, { maxRedirects: 0 });
  expect([200, 206, 302]).toContain(file.status());
  const minutes = (Date.now() - started) / 60_000;
  console.log(`first video in ${minutes.toFixed(1)} min`);
  expect(minutes).toBeLessThan(10);
});
