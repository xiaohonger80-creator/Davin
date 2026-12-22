import { defineConfig, devices } from "@playwright/test";

/**
 * Launch E2E tests. They need a production build started with the local test switches:
 *   KVAOS_ALLOW_OUTBOX=1 (dev mailbox for verification links), KVAOS_BILLING_SIMULATOR=1,
 *   KVAOS_ADMIN_EMAILS=admin-e2e@kvaos.test, KVAOS_ALLOW_DEV_KEY=1 — and a throwaway KVAOS_STORAGE_DIR.
 * Locally: start that server on port 3100 (or set KVAOS_E2E_URL) and run `npm run e2e`.
 * Without a running server (CI), Playwright starts one itself with those switches.
 * Browser: the installed Google Chrome by default (no download); KVAOS_E2E_CHANNEL=chromium in CI.
 */
const BASE = process.env.KVAOS_E2E_URL ?? "http://localhost:3100";
const channel = process.env.KVAOS_E2E_CHANNEL === "chromium" ? undefined : "chrome";

export default defineConfig({
  testDir: ".",
  timeout: 10 * 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"], ["html", { outputFolder: "report", open: "never" }]],
  outputDir: "results",
  use: { baseURL: BASE, channel, actionTimeout: 20_000, navigationTimeout: 60_000, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "phone", testMatch: /first-video\.spec\.ts/, use: { ...devices["Pixel 7"], channel } },
    { name: "desktop", testMatch: /(billing|roles|admin|colours|davin-review|security)\.spec\.ts/, use: { viewport: { width: 1280, height: 800 }, channel } },
    // Load tests run only when asked: KVAOS_LOAD=1 npm run e2e -- --project load
    { name: "load", testMatch: /\.load\.spec\.ts/, use: { viewport: { width: 1280, height: 800 }, channel } },
  ],
  webServer: {
    command: "npm run start -w @kvaos/web -- --port 3100",
    url: `${BASE}/api/health`,
    reuseExistingServer: true,
    timeout: 120_000,
    env: {
      KVAOS_STORAGE_DIR: process.env.KVAOS_STORAGE_DIR ?? "storage/e2e",
      KVAOS_DAVIN_REHEARSAL: "1",
      KVAOS_APP_URL: BASE,
      KVAOS_ALLOW_OUTBOX: "1",
      KVAOS_ALLOW_DEV_KEY: "1",
      KVAOS_BILLING_SIMULATOR: "1",
      KVAOS_ADMIN_EMAILS: "admin-e2e@kvaos.test",
    },
  },
});
