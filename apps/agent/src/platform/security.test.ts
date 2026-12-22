import { describe, expect, it } from "vitest";
import { afterFailure, isLocked, LOCKOUT, passwordProblem } from "./security";

describe("password rules", () => {
  it("refuses short, common, repeated, sequential and email-based passwords", () => {
    expect(passwordProblem("short1")).toMatch(/10 characters/);
    expect(passwordProblem("password123")).toMatch(/common/);
    expect(passwordProblem("Cambodia123!")).toMatch(/common/);
    expect(passwordProblem("aaaaaaaaaaaa")).toMatch(/repeat/);
    expect(passwordProblem("1234567890")).toMatch(/common|sequence/);
    expect(passwordProblem("qwertyuiopas")).toMatch(/sequence/);
    expect(passwordProblem("sokha-2026-video", "sokha@example.com")).toMatch(/email name/);
  });
  it("accepts a reasonable password", () => {
    expect(passwordProblem("e2e-pass-12345")).toBeNull();
    expect(passwordProblem("ស្រូវ-ក្រហម-2026")).toBeNull();
  });
});

describe("account lockout", () => {
  const t0 = new Date("2026-12-22T10:00:00Z");
  it("locks after the 10th failure inside 15 minutes, for 15 minutes", () => {
    let s = { failedLogins: 0, firstFailedAt: null as Date | null, lockedUntil: null as Date | null };
    for (let i = 1; i < LOCKOUT.maxFailures; i++) {
      s = afterFailure(s, new Date(t0.getTime() + i * 1000));
      expect(isLocked(s, new Date(t0.getTime() + i * 1000))).toBe(false);
    }
    const last = afterFailure(s, new Date(t0.getTime() + 60_000));
    expect(last.lockedNow).toBe(true);
    expect(isLocked(last, new Date(t0.getTime() + 5 * 60_000))).toBe(true);
    expect(isLocked(last, new Date(t0.getTime() + 17 * 60_000))).toBe(false);
  });
  it("starts a new count when the window has passed", () => {
    const s = afterFailure({ failedLogins: 9, firstFailedAt: t0, lockedUntil: null }, new Date(t0.getTime() + 16 * 60_000));
    expect(s.failedLogins).toBe(1);
    expect(s.lockedNow).toBe(false);
  });
});
