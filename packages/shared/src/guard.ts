/**
 * Budget & safety guard (Phase 4): pure rules, enforced by `canUseTool` and every generation entry point
 * (chat, Studio, Storyboard), outside the model. Each rule has a unit test.
 */

export type GuardCode =
  | "no_plan"
  | "plan_not_approved"
  | "over_plan_budget"
  | "plan_over_budget"
  | "over_daily_cap"
  | "insufficient_balance"
  | "publish_not_approved"
  | "no_consent"
  | "consent_revoked";

export type GuardDecision = { allow: true } | { allow: false; code: GuardCode; reason: string };

const deny = (code: GuardCode, reason: string): GuardDecision => ({ allow: false, code, reason });

export type SpendInput = {
  /** Credits this call would hold. */
  estimate: number;
  /** Workspace balance from the ledger. */
  balance: number;
  /** Credits already spent or held today by the workspace, and its daily cap. */
  dailyCommitted: number;
  dailyCap: number;
  /** The project's latest plan, if any. `budget` = the approved budget; `committed` = spent/held since approval. */
  plan?: { status: string; budget: number; committed: number } | null;
  /**
   * The user approved this exact spend in the app (clicked Generate next to the estimate). It stands in for plan
   * approval for this one call; the balance and the daily cap still apply. Never set from model/tool input.
   */
  userApprovedCredits?: number;
  /** L3 autonomy: Davin may spend up to the project's auto-approve budget without a plan approval. */
  autoApproveBudget?: number;
  /** Spent/held by the project (for the auto-approve budget). */
  projectCommitted?: number;
};

/** A paid call must fit the balance, the daily cap, and the approved plan budget (or the user's direct approval). */
export const checkSpend = (i: SpendInput): GuardDecision => {
  const est = Math.max(0, Math.ceil(i.estimate));
  if (est === 0) return { allow: true };
  if (est > i.balance) return deny("insufficient_balance", `Needs ${est} credits but the balance is ${i.balance}. Ask the user to add credits.`);
  if (i.dailyCommitted + est > i.dailyCap)
    return deny("over_daily_cap", `Today's spend would reach ${i.dailyCommitted + est} credits, over the workspace daily cap of ${i.dailyCap}. Ask the user to raise the cap or wait until tomorrow.`);
  if (i.userApprovedCredits !== undefined) {
    if (est > i.userApprovedCredits) return deny("over_plan_budget", `This costs ${est} credits, more than the ${i.userApprovedCredits} the user approved.`);
    return { allow: true };
  }
  if (i.autoApproveBudget !== undefined && i.autoApproveBudget > 0 && (i.projectCommitted ?? 0) + est <= i.autoApproveBudget) return { allow: true };
  if (!i.plan) return deny("no_plan", "Paid generation needs an approved plan with an estimate. Call plan_video first.");
  if (i.plan.status !== "approved") return deny("plan_not_approved", "The plan is not approved yet. Stop and ask the user to approve it (approval only comes from the user in the app).");
  if (i.plan.committed + est > i.plan.budget)
    return deny(
      "over_plan_budget",
      `This would bring the plan's spend to ${i.plan.committed + est} credits, over the approved budget of ${i.plan.budget}. Stop and ask the user to approve more.`,
    );
  return { allow: true };
};

/** Approving a plan whose estimate is above the project budget is refused: the user must raise the budget first. */
export const checkPlanBudget = (i: { estimate: number; projectBudget: number; balance: number }): GuardDecision => {
  if (i.projectBudget > 0 && i.estimate > i.projectBudget)
    return deny("plan_over_budget", `The plan is estimated at ${i.estimate} credits, above the project budget of ${i.projectBudget}. Raise the budget or ask Davin for a cheaper plan.`);
  if (i.estimate > i.balance) return deny("insufficient_balance", `The plan needs ${i.estimate} credits but the balance is ${i.balance}.`);
  return { allow: true };
};

/** Publishing to any platform needs the user's explicit approval of that exact publish. */
export const checkPublish = (i: { approvedByUser: boolean }): GuardDecision =>
  i.approvedByUser ? { allow: true } : deny("publish_not_approved", "Publishing needs the user's approval in the app. Ask them first.");

/**
 * Anything based on a real person (cloned voice, real face) needs a consent record: an uploaded recording of the
 * person agreeing + the checked statement. Fictional characters (generated faces) need none.
 */
export const checkConsent = (i: { personBased: boolean; consent?: { id: string; revokedAt?: Date | string | null } | null }): GuardDecision => {
  if (!i.personBased) return { allow: true };
  if (!i.consent)
    return deny(
      "no_consent",
      "This uses a real person's face or voice. A consent record is required first: upload a short recording of the person saying they agree, and tick the consent statement (Library → the entity → Consent).",
    );
  if (i.consent.revokedAt) return deny("consent_revoked", `Consent ${i.consent.id} was revoked. The person's face/voice can no longer be used.`);
  return { allow: true };
};
