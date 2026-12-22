import { expect, test } from "@playwright/test";
import { api, onboardWithTemplate, signUp, uniqueEmail, verifyEmail } from "./helpers";

/**
 * Davin end to end with the rehearsal model (KVAOS_DAVIN_REHEARSAL=1 on the test server, no Claude calls):
 * prompt → plan → Approve → edit → draft render → delivery package → download; then a reviewer with only the
 * review link comments on a frame and approves, and the owner sees both.
 */
test("Davin prompt → approve → download, then a reviewer comments via the review link", async ({ page, browser }) => {
  test.setTimeout(12 * 60_000);
  const email = uniqueEmail("davin");
  await signUp(page, { name: "Davin Tester", email });
  await verifyEmail(page, email);
  const projectId = await onboardWithTemplate(page);
  await page.goto(`/app/p/${projectId}`);

  // 1. Davin greets a new project; an example idea fills the message box. Then prompt Davin.
  const welcome = page.getByTestId("davin-welcome");
  await expect(welcome).toContainText(/Davin/);
  const box = page.getByRole("textbox", { name: /Tell Davin|ប្រាប់ Davin/ });
  await welcome.getByRole("button").first().click();
  await expect(box).not.toHaveValue("");
  await box.fill("Make the background Khmer blue and give me a draft to download");
  await box.press("Enter");

  // 2. The plan needs the user's approval (autonomy L2).
  const approve = page.getByRole("button", { name: /Approve plan|យល់ព្រមលើផែនការ/ });
  await expect(approve).toBeVisible({ timeout: 60_000 });
  await approve.click();

  // 3. Davin edits, renders and packages; the chat shows the edit, the render card and "done".
  await expect(page.getByText(/Khmer blue background/).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/\(rehearsal\) រួចរាល់/)).toBeVisible({ timeout: 8 * 60_000 });
  const doc = await api<{ doc: { background?: string } }>(page, `/api/projects/${projectId}/composition`);
  expect(doc.json.doc.background).toBe("#032EA1");

  // 4. Download the MP4 from the chat card.
  const link = page.getByRole("link", { name: /MP4/ }).first();
  const href = await link.getAttribute("href");
  expect(href).toMatch(/^\/api\/renders\/[^/]+\/file\?download/);
  const file = await page.request.get(href!);
  expect(file.status()).toBe(200);
  expect(file.headers()["content-type"]).toContain("video/mp4");
  expect((await file.body()).length).toBeGreaterThan(10_000);

  // 5. A review link, opened by someone with no account.
  const share = await api<{ id: string; url: string }>(page, `/api/projects/${projectId}/export`, { method: "POST", body: { action: "share", kind: "review" } });
  expect(share.status, JSON.stringify(share.json)).toBe(200);
  const guest = await browser.newContext();
  const reviewer = await guest.newPage();
  await reviewer.goto(share.json.url);
  await expect(reviewer.locator("video")).toBeVisible();
  await reviewer.getByLabel(/Your name|ឈ្មោះរបស់អ្នក/).fill("Sokha (client)");
  await reviewer.getByLabel(/Comment at|មតិនៅ/).fill("Please make the logo bigger here");
  await reviewer.getByRole("button", { name: /Add comment|បន្ថែមមតិ/ }).click();
  await expect(reviewer.getByText("Please make the logo bigger here")).toBeVisible();
  await reviewer.getByRole("button", { name: /^✅/ }).click();
  await guest.close();

  // 6. The owner sees the comment.
  await expect
    .poll(async () => JSON.stringify((await api(page, `/api/projects/${projectId}/comments`)).json), { timeout: 15_000 })
    .toContain("Please make the logo bigger here");

  // 7. Davin learned from this video: a lesson built by Davin, scored up by the delivery and the client's approval.
  await expect
    .poll(async () => {
      const l = (await api<{ lessons: { projectId: string; source: string; score: number; signals: { approvals?: number; delivered?: boolean } }[] }>(page, "/api/lessons")).json.lessons.find((x) => x.projectId === projectId);
      return l ? `${l.source}:${l.signals.approvals ?? 0}:${!!l.signals.delivered}` : "none";
    }, { timeout: 15_000 })
    .toBe("davin:1:true");
  await page.goto("/app/learning");
  await expect(page.locator(`[data-source="davin"]`).first()).toBeVisible();
  // Sharing is off by default; the owner can turn it on and off again.
  const sharing = page.getByTestId("lessons-sharing");
  await expect(sharing).toContainText(/Not sharing|មិនចែករំលែក/);
  await sharing.getByRole("button", { name: /Turn sharing on|បើកការចែករំលែក/ }).click();
  await expect(sharing).toContainText(/Sharing|កំពុងចែករំលែក/);
  await sharing.getByRole("button", { name: /Stop sharing|ឈប់ចែករំលែក/ }).click();
  await expect(sharing).toContainText(/Not sharing|មិនចែករំលែក/);
});
