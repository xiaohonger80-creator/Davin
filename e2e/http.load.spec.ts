import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { onboardWithTemplate, signUp, uniqueEmail, verifyEmail } from "./helpers";

/**
 * HTTP load test with signed-in traffic (run on its own: KVAOS_LOAD=1 npm run e2e -- --project load -g http).
 * Signs up a test account, then runs scripts/load-test.ts with its session cookie (passed through the environment,
 * never printed). Users / duration / think time: KVAOS_LOAD_VUS (1000), KVAOS_LOAD_SECONDS (120), KVAOS_LOAD_THINK (2000 ms).
 */
test("http: 1,000 simulated users on public pages, health and signed-in API", async ({ page, baseURL }) => {
  test.skip(process.env.KVAOS_LOAD !== "1", "load test: set KVAOS_LOAD=1");
  test.setTimeout(15 * 60_000);
  const email = uniqueEmail("http-load");
  await signUp(page, { name: "Load", email });
  await verifyEmail(page, email);
  await onboardWithTemplate(page);
  const session = (await page.context().cookies()).find((c) => c.name === "kvaos_session");
  expect(session).toBeTruthy();

  const r = spawnSync(
    process.execPath,
    ["--import", "tsx", resolve("scripts/load-test.ts"), "--url", baseURL!, "--vus", process.env.KVAOS_LOAD_VUS ?? "1000", "--duration", process.env.KVAOS_LOAD_SECONDS ?? "120", "--ramp", "30", "--think", process.env.KVAOS_LOAD_THINK ?? "2000"],
    { env: { ...process.env, KVAOS_LOAD_COOKIE: `kvaos_session=${session!.value}` }, encoding: "utf8", timeout: 14 * 60_000, maxBuffer: 16 * 1024 * 1024 },
  );
  console.log(r.stdout);
  if (r.stderr) console.log(r.stderr.slice(-2000));
  expect(r.status, "load-test thresholds").toBe(0);
});
