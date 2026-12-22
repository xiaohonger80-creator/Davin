import { expect, test, type Page } from "@playwright/test";
import { PASSWORD, signUp, uniqueEmail, verifyEmail } from "./helpers";

const BAD = /Invalid email or password/;
const LOCKED = /Too many wrong passwords/;
const TOO_MANY = /Too many attempts|too many/i;

/** One sign-in attempt; waits out the per-IP rate limit (shared with other tests) instead of counting it. */
const attempt = async (page: Page, email: string, password: string) => {
  for (let tries = 0; tries < 3; tries++) {
    await page.goto("/login");
    await page.locator('form:has(input[name="password"]) input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill(password);
    await page.locator('form:has(input[name="password"]) button').click();
    const msg = page.getByRole("alert").filter({ hasText: /Invalid email or password|Too many/ }).first();
    await expect(msg).toBeVisible();
    const text = (await msg.textContent()) ?? "";
    if (LOCKED.test(text) || BAD.test(text)) return text;
    if (TOO_MANY.test(text)) { await page.waitForTimeout(61_000); continue; }
    return text;
  }
  throw new Error("still rate limited");
};

test("10 wrong passwords lock the account; the right one is refused while locked; owner gets an email", async ({ browser }) => {
  test.setTimeout(6 * 60_000);
  const owner = await browser.newPage();
  const email = uniqueEmail("lockout");
  await signUp(owner, { name: "Lockout", email });
  await verifyEmail(owner, email);

  const attacker = await (await browser.newContext()).newPage();
  for (let i = 1; i <= 10; i++) {
    const text = await attempt(attacker, email, `wrong-guess-${i}-zz`);
    expect(text, `attempt ${i}`).toMatch(i < 10 ? BAD : LOCKED);
  }
  // Wait out the per-IP limit so the next answer can only come from the account lock.
  await attacker.waitForTimeout(61_000);
  expect(await attempt(attacker, email, PASSWORD)).toMatch(LOCKED);
  await expect(attacker).toHaveURL(/\/login/);

  await owner.goto("/dev/mailbox");
  await expect(owner.locator("li", { hasText: email }).filter({ hasText: /locked/i }).first()).toBeVisible();
});

test("weak passwords are refused at sign-up", async ({ page }) => {
  await page.goto("/signup");
  await page.locator('input[name="name"]').fill("Weak");
  await page.locator('input[name="email"]').fill(uniqueEmail("weak"));
  // 10+ characters (passes the browser check) but on the common list.
  await page.locator('input[name="password"]').fill("1234567890");
  await page.locator('input[name="terms"]').check();
  await page.locator('form:has(input[name="terms"]) button').click();
  await expect(page).toHaveURL(/\/signup/);
  await expect(page.getByRole("alert").filter({ hasText: /password/i }).first()).toBeVisible();
});
