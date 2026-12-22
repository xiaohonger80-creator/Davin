import { describe, expect, it } from "vitest";
import { checkConsent, checkPlanBudget, checkPublish, checkSpend, type SpendInput } from "./guard";

const base: SpendInput = { estimate: 10, balance: 1000, dailyCommitted: 0, dailyCap: 500, plan: { status: "approved", budget: 100, committed: 0 } };
const code = (d: ReturnType<typeof checkSpend>) => (d.allow ? "allow" : d.code);

describe("checkSpend", () => {
  it("allows a call inside the approved plan budget", () => expect(code(checkSpend(base))).toBe("allow"));
  it("free calls always pass", () => expect(code(checkSpend({ ...base, estimate: 0, plan: null, balance: 0 }))).toBe("allow"));
  it("blocks when the balance is too low", () => expect(code(checkSpend({ ...base, balance: 9 }))).toBe("insufficient_balance"));
  it("blocks over the workspace daily cap", () => expect(code(checkSpend({ ...base, dailyCommitted: 495 }))).toBe("over_daily_cap"));
  it("blocks without a plan", () => expect(code(checkSpend({ ...base, plan: null }))).toBe("no_plan"));
  it("blocks while the plan is not approved", () => expect(code(checkSpend({ ...base, plan: { status: "proposed", budget: 100, committed: 0 } }))).toBe("plan_not_approved"));
  it("blocks a call that would exceed the approved plan budget", () => {
    expect(code(checkSpend({ ...base, plan: { status: "approved", budget: 100, committed: 95 } }))).toBe("over_plan_budget");
    expect(code(checkSpend({ ...base, plan: { status: "approved", budget: 100, committed: 90 } }))).toBe("allow");
  });
  it("a direct user approval covers exactly the approved amount, cap and balance still apply", () => {
    expect(code(checkSpend({ ...base, plan: null, userApprovedCredits: 10 }))).toBe("allow");
    expect(code(checkSpend({ ...base, plan: null, userApprovedCredits: 9 }))).toBe("over_plan_budget");
    expect(code(checkSpend({ ...base, plan: null, userApprovedCredits: 10, dailyCommitted: 495 }))).toBe("over_daily_cap");
  });
  it("L3 auto-approve budget allows spend without a plan up to the limit", () => {
    expect(code(checkSpend({ ...base, plan: null, autoApproveBudget: 50, projectCommitted: 40 }))).toBe("allow");
    expect(code(checkSpend({ ...base, plan: null, autoApproveBudget: 50, projectCommitted: 45 }))).toBe("no_plan");
  });
});

describe("checkPlanBudget", () => {
  it("refuses a plan estimated above the project budget", () => {
    expect(checkPlanBudget({ estimate: 120, projectBudget: 100, balance: 1000 })).toMatchObject({ allow: false, code: "plan_over_budget" });
    expect(checkPlanBudget({ estimate: 80, projectBudget: 100, balance: 1000 }).allow).toBe(true);
    expect(checkPlanBudget({ estimate: 80, projectBudget: 0, balance: 50 })).toMatchObject({ allow: false, code: "insufficient_balance" });
  });
});

describe("publish and consent", () => {
  it("publishing needs approval", () => {
    expect(checkPublish({ approvedByUser: false })).toMatchObject({ allow: false, code: "publish_not_approved" });
    expect(checkPublish({ approvedByUser: true }).allow).toBe(true);
  });
  it("a real person needs a valid consent record; fictional characters do not", () => {
    expect(checkConsent({ personBased: false }).allow).toBe(true);
    const d = checkConsent({ personBased: true, consent: null });
    expect(d).toMatchObject({ allow: false, code: "no_consent" });
    expect(!d.allow && d.reason).toMatch(/recording/);
    expect(checkConsent({ personBased: true, consent: { id: "c1", revokedAt: new Date() } })).toMatchObject({ allow: false, code: "consent_revoked" });
    expect(checkConsent({ personBased: true, consent: { id: "c1" } }).allow).toBe(true);
  });
});
