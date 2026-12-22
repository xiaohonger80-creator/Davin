import { expect, test } from "@playwright/test";
import { api, mailLink, onboardWithTemplate, signUp, uniqueEmail, verifyEmail } from "./helpers";

/** Done-when #3: a Reviewer can comment and approve but cannot render or spend. */
test("reviewer can approve but cannot render or spend", async ({ browser }) => {
  const owner = await browser.newPage();
  const ownerEmail = uniqueEmail("owner");
  await signUp(owner, { name: "Owner", email: ownerEmail });
  const projectId = await onboardWithTemplate(owner);
  await verifyEmail(owner, ownerEmail);

  // Free has one seat: the owner upgrades to Pro (3 seats) first, then invites a reviewer.
  await owner.goto("/app/settings/billing");
  expect((await api(owner, "/api/billing/simulate", { method: "POST", body: { action: "subscribe", plan: "pro" } })).status).toBe(200);
  const reviewerEmail = uniqueEmail("reviewer");
  await owner.goto("/app/settings/members");
  const inv = await api(owner, "/api/team", { method: "POST", body: { action: "invite", email: reviewerEmail, role: "reviewer" } });
  expect(inv.status, JSON.stringify(inv.json)).toBe(200);
  const inviteHref = await mailLink(owner, reviewerEmail, "invite");
  const token = new URL(inviteHref, "http://x").searchParams.get("token")!;

  // Reviewer signs up from the invite and accepts it.
  const reviewer = await (await browser.newContext()).newPage();
  await signUp(reviewer, { name: "Reviewer", email: reviewerEmail, path: `/signup?invite=${encodeURIComponent(token)}&email=${encodeURIComponent(reviewerEmail)}` });
  await expect(reviewer).toHaveURL(/\/invite/);
  await reviewer.locator('form:has(input[name="token"]) button').first().click();
  await reviewer.waitForURL(/\/app/);
  await verifyEmail(reviewer, reviewerEmail);

  // The project opens read-only with the review bar.
  await reviewer.goto(`/app/p/${projectId}`);
  await expect(reviewer.getByRole("button", { name: /យល់ព្រម|Approve/ }).first()).toBeVisible();

  // Approve: allowed.
  const ok = await api(reviewer, `/api/projects/${projectId}/approval`, { method: "POST", body: { decision: "approve", note: "Looks good" } });
  expect(ok.status, JSON.stringify(ok.json)).toBe(200);

  // Render, spend on Davin, edit: refused.
  expect((await api(reviewer, `/api/projects/${projectId}/renders`, { method: "POST", body: { tier: "draft" } })).status).toBe(403);
  expect((await api(reviewer, `/api/projects/${projectId}/davin`, { method: "POST", body: { message: "make a video" } })).status).toBe(403);
  expect((await api(reviewer, `/api/projects/${projectId}/davin`, { method: "PATCH", body: { autonomy: "L1" } })).status).toBe(403);

  // The owner sees the approval.
  const decisions = await api<{ decisions: Array<{ decision: string }> }>(owner, `/api/projects/${projectId}/approval`);
  expect(decisions.json.decisions.some((d) => d.decision === "approve")).toBe(true);
});
