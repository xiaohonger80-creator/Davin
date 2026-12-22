import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { api, onboardWithTemplate, renderDraft, signUp, totp, uniqueEmail, verifyEmail } from "./helpers";

const SECRET_FILE = join(dirname(fileURLToPath(import.meta.url)), ".state", "admin-totp");

/** Done-when #4: an admin moderation takedown appears in the audit log (admin console behind 2FA). */
test("public report → admin (2FA) takes it down → audit log + share disabled", async ({ browser }) => {
  // A creator shares a project publicly.
  const creator = await browser.newPage();
  const creatorEmail = uniqueEmail("creator");
  await signUp(creator, { name: "Creator", email: creatorEmail });
  const projectId = await onboardWithTemplate(creator);
  await verifyEmail(creator, creatorEmail);
  await creator.goto(`/app/p/${projectId}`);
  const renderId = await renderDraft(creator, projectId);
  const share = await api<{ id: string }>(creator, `/api/projects/${projectId}/export`, { method: "POST", body: { action: "share", kind: "watch", renderId } });
  expect(share.status, JSON.stringify(share.json)).toBe(200);
  const sid = share.json.id;

  // A visitor reports it.
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`/v/${sid}`);
  const rep = await api(visitor, "/api/report", { method: "POST", body: { shareId: sid, reason: "spam", detail: "e2e report" } });
  expect(rep.status, JSON.stringify(rep.json)).toBe(200);

  // The platform admin (KVAOS_ADMIN_EMAILS) signs up, verifies and is sent to 2FA set-up.
  const admin = await (await browser.newContext()).newPage();
  const adminEmail = "admin-e2e@kvaos.test";
  await admin.goto("/login");
  await admin.locator('form:has(input[name="password"]) input[name="email"]').fill(adminEmail);
  await admin.locator('input[name="password"]').fill("e2e-pass-12345");
  await admin.locator('form:has(input[name="password"]) button').click();
  await admin.waitForTimeout(1000);
  if (/\/login/.test(admin.url())) {
    await signUp(admin, { name: "Admin", email: adminEmail });
    await verifyEmail(admin, adminEmail);
  }
  await admin.goto("/admin");
  await expect(admin).toHaveURL(/\/admin\/2fa/);
  if (await admin.getByRole("button", { name: "Set up two-factor" }).count()) {
    await admin.getByRole("button", { name: "Set up two-factor" }).click();
    await admin.waitForURL(/setup=1/);
  }
  // Like an authenticator app, keep the secret after set-up so later runs can sign in again.
  const secretEl = admin.locator("[data-testid=totp-secret]");
  let secret: string;
  if (await secretEl.count()) {
    secret = (await secretEl.textContent())!.replace(/\s/g, "");
    mkdirSync(dirname(SECRET_FILE), { recursive: true });
    writeFileSync(SECRET_FILE, secret);
  } else if (existsSync(SECRET_FILE)) secret = readFileSync(SECRET_FILE, "utf8").trim();
  else throw new Error("2FA is already on for the admin account and no saved secret: use a fresh KVAOS_STORAGE_DIR");
  await admin.locator('input[name="code"]').fill(totp(secret));
  await admin.locator('form:has(input[name="code"]) button').click();
  await admin.waitForURL((u) => u.pathname === "/admin");

  // Take the reported item down, with a reason.
  await admin.goto("/admin/moderation");
  const item = admin.locator("[data-testid=mod-item]", { hasText: `share:${sid}` });
  await expect(item).toBeVisible();
  const takedown = item.locator("form", { has: admin.getByRole("button", { name: "Take down" }) });
  await takedown.locator('input[name="reason"]').fill("E2E takedown: spam");
  admin.once("dialog", (d) => d.accept());
  await takedown.getByRole("button", { name: "Take down" }).click();
  await expect.poll(async () => { await admin.goto("/admin/moderation?status=taken_down"); return admin.locator("[data-testid=mod-item]", { hasText: `share:${sid}` }).count(); }, { timeout: 20_000 }).toBe(1);

  // Audit log shows it; the share no longer plays.
  await admin.goto("/admin/audit");
  await expect(admin.locator("tr", { hasText: "moderation.taken_down" }).filter({ hasText: sid }).first()).toBeVisible();
  const watch = await visitor.request.get(`/v/${sid}`);
  expect(watch.status()).toBe(404);

  // Kill switch: public shares off → the creator gets a clear 503; back to default → works again.
  const setFlag = async (enabled: "on" | "off" | "default") => {
    await admin.goto("/admin/flags");
    const row = admin.locator("[data-flag=public_shares]");
    await row.locator('select[name="enabled"]').selectOption(enabled);
    await row.locator('input[name="reason"]').fill(`E2E kill switch ${enabled}`);
    await row.getByRole("button", { name: "Apply" }).click();
    await expect.poll(async () => { await admin.goto("/admin/flags"); return admin.locator("[data-flag=public_shares] td").nth(1).textContent(); }).toMatch(enabled === "off" ? /^off \(set\)/ : enabled === "on" ? /^on \(set\)/ : /^on \(default\)/);
  };
  try {
    await setFlag("off");
    const blocked = await api<{ error: string; feature?: string }>(creator, `/api/projects/${projectId}/export`, { method: "POST", body: { action: "share", kind: "watch", renderId } });
    expect(blocked.status).toBe(503);
    expect(blocked.json.feature).toBe("public_shares");
  } finally {
    await setFlag("default"); // never leave the switch off for the tests after this one
  }
  const again = await api(creator, `/api/projects/${projectId}/export`, { method: "POST", body: { action: "share", kind: "watch", renderId } });
  expect(again.status).toBe(200);

  // Model registry: raise a model's priority; the router sees it, the audit log records it; then clear it.
  await admin.goto("/admin/models");
  const model = admin.locator("tr[data-model]").first();
  const modelId = (await model.getAttribute("data-model"))!;
  await model.locator('input[name="priority"]').fill("7");
  await model.locator('input[name="reason"]').first().fill("E2E priority");
  await model.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => ((await api<{ models: Array<{ id: string; priority?: number }> }>(admin, "/api/models")).json.models.find((m) => m.id === modelId)?.priority)).toBe(7);
  await admin.goto("/admin/models");
  const row = admin.locator(`tr[data-model="${modelId}"]`);
  const clear = row.locator("form", { has: admin.getByRole("button", { name: "Clear override" }) });
  await clear.locator('input[name="reason"]').fill("E2E cleanup");
  await clear.getByRole("button", { name: "Clear override" }).click();
  await expect.poll(async () => ((await api<{ models: Array<{ id: string; priority?: number }> }>(admin, "/api/models")).json.models.find((m) => m.id === modelId)?.priority)).toBe(0);
  await admin.goto("/admin/audit");
  await expect(admin.locator("tr", { hasText: "admin.set_flag" }).first()).toBeVisible();
  await expect(admin.locator("tr", { hasText: "admin.set_model" }).first()).toBeVisible();
});
