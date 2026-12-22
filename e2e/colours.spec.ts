import { expect, test } from "@playwright/test";
import { api, onboardWithTemplate, signUp, uniqueEmail } from "./helpers";

type Doc = { background?: string; tracks: Array<{ layers: Array<{ id: string; type: string; props?: Record<string, unknown> }> }> };

/** Studio colour picking: the video background, caption text and caption box. */
test("pick video background and caption colours in the Studio", async ({ page, context }) => {
  await context.addCookies([{ name: "lang", value: "en", url: test.info().project.use.baseURL ?? "http://localhost:3100" }]);
  await signUp(page, { name: "Colour Tester", email: uniqueEmail("colours") });
  const projectId = await onboardWithTemplate(page);
  await page.goto(`/app/p/${projectId}`);
  const doc = async () => (await api<{ doc: Doc }>(page, `/api/projects/${projectId}/composition`)).json.doc;
  const caption = async () => (await doc()).tracks.flatMap((t) => t.layers).find((l) => l.type === "caption")!;

  // Nothing selected: the Video colours panel.
  const video = page.locator("[data-testid=video-colours]");
  await expect(video).toBeVisible();
  await video.getByRole("button", { name: /^Video background:/ }).click();
  await video.getByLabel("Video background value").fill("#032EA1");
  await video.getByLabel("Video background value").press("Enter");
  await expect.poll(async () => (await doc()).background).toBe("#032EA1");

  // Caption text colour via a swatch, caption box via the exact value.
  const capPanel = video.locator("[data-testid=layer-colours]").filter({ hasText: "Caption text" });
  await capPanel.getByRole("button", { name: /^Caption text:/ }).click();
  await capPanel.getByRole("button", { name: "#FACC15" }).first().click();
  await expect.poll(async () => (await caption()).props?.color, { timeout: 5000 }).toBe("#FACC15");
  await capPanel.getByRole("button", { name: /^Caption box:/ }).click();
  await capPanel.getByLabel("Caption box value").fill("rgba(3,46,161,0.8)");
  await capPanel.getByLabel("Caption box value").press("Enter");
  await expect.poll(async () => (await caption()).props?.background).toBe("rgba(3,46,161,0.8)");

  // Selecting the caption layer shows the same colours in the inspector; reset returns to the default.
  await page.getByRole("tab", { name: "Layers" }).click();
  await page.getByRole("button", { name: /^Captions/ }).first().click();
  await page.getByRole("tab", { name: "Inspector" }).click();
  const layerPanel = page.locator("[data-testid=layer-colours]").first();
  await expect(layerPanel).toContainText("Caption text");
  await layerPanel.getByRole("button", { name: "Reset Caption text" }).click();
  await expect.poll(async () => (await caption()).props?.color).toBeUndefined();

  // Colour text that is not a colour is refused by the server.
  const bad = await api(page, `/api/projects/${projectId}/edit`, { method: "POST", body: { ops: [{ op: "set_background", color: "url(https://evil)" }] } });
  expect(bad.status).toBeGreaterThanOrEqual(400);

  await page.screenshot({ path: "e2e/results/colours-studio.png" });
});
