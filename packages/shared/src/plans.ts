import type { CompositionDoc } from "./composition";
import { RENDER_TIERS, tierFps, type RenderTierId } from "./tiers";
import type { Autonomy } from "./agent";

/**
 * Plans and limits (master prompt §20.5). Names, prices and credit amounts are PLACEHOLDERS: set real
 * numbers from measured costs plus margin before launch. Every limit here is checked on the server.
 */
export type PlanId = "free" | "creator" | "pro" | "studio";

export type PlanSpec = {
  id: PlanId;
  name: { km: string; en: string };
  /** Placeholder monthly price in US cents (Stripe holds the real price). */
  priceCents: number;
  monthlyCredits: number;
  tiers: RenderTierId[];
  maxFps: number;
  watermark: boolean;
  /** null = unlimited */
  maxProjects: number | null;
  maxAutonomy: Autonomy;
  api: boolean;
  brandKit: boolean;
  seats: number;
  roles: boolean;
  renderPriority: number;
};

export const PLANS: Record<PlanId, PlanSpec> = {
  free: { id: "free", name: { km: "ឥតគិតថ្លៃ", en: "Free" }, priceCents: 0, monthlyCredits: 300, tiers: ["draft", "social"], maxFps: 30, watermark: true, maxProjects: 3, maxAutonomy: "L2", api: false, brandKit: false, seats: 1, roles: false, renderPriority: 0 },
  creator: { id: "creator", name: { km: "អ្នកបង្កើត", en: "Creator" }, priceCents: 1500, monthlyCredits: 3000, tiers: ["draft", "social"], maxFps: 60, watermark: false, maxProjects: 25, maxAutonomy: "L2", api: false, brandKit: true, seats: 1, roles: false, renderPriority: 1 },
  pro: { id: "pro", name: { km: "អាជីព", en: "Pro" }, priceCents: 4900, monthlyCredits: 12000, tiers: ["draft", "social", "hd_pro", "uhd"], maxFps: 60, watermark: false, maxProjects: 200, maxAutonomy: "L3", api: true, brandKit: true, seats: 3, roles: true, renderPriority: 2 },
  studio: { id: "studio", name: { km: "ស្ទូឌីយោ / ក្រុម", en: "Studio / Team" }, priceCents: 19900, monthlyCredits: 40000, tiers: ["draft", "social", "hd_pro", "uhd", "uhd_hfr"], maxFps: 120, watermark: false, maxProjects: null, maxAutonomy: "L3", api: true, brandKit: true, seats: 10, roles: true, renderPriority: 3 },
};

export const PLAN_ORDER: PlanId[] = ["free", "creator", "pro", "studio"];
export const isPlanId = (v: unknown): v is PlanId => typeof v === "string" && v in PLANS;
export const planOf = (id: string | null | undefined): PlanSpec => PLANS[isPlanId(id) ? id : "free"];

/** One-time credit packs (placeholders). */
export const TOPUPS = [
  { id: "topup_1k", credits: 1000, priceCents: 500 },
  { id: "topup_5k", credits: 5000, priceCents: 2000 },
  { id: "topup_20k", credits: 20000, priceCents: 7000 },
] as const;
export type TopupId = (typeof TOPUPS)[number]["id"];

export type LimitCheck = { ok: true } | { ok: false; code: string; message: { km: string; en: string }; upgradeTo?: PlanId };

const ok: LimitCheck = { ok: true };
const smallestPlan = (test: (p: PlanSpec) => boolean): PlanId | undefined => PLAN_ORDER.find((id) => test(PLANS[id]));
const deny = (code: string, en: string, km: string, upgradeTo?: PlanId): LimitCheck => ({ ok: false, code, message: { en, km }, upgradeTo });

export const checkRenderLimits = (planId: string | null | undefined, tier: RenderTierId, docFps: number): LimitCheck => {
  const plan = planOf(planId);
  const t = RENDER_TIERS[tier];
  if (!t) return deny("tier", `Unknown tier ${tier}`, `មិនស្គាល់កម្រិត ${tier}`);
  if (!plan.tiers.includes(tier))
    return deny("tier", `${t.label} is not in the ${plan.name.en} plan.`, `${t.label} មិនមានក្នុងគម្រោង ${plan.name.km} ទេ។`, smallestPlan((p) => p.tiers.includes(tier)));
  const fps = tierFps(t, docFps);
  if (fps > plan.maxFps)
    return deny("fps", `${fps} fps needs a higher plan (yours allows ${plan.maxFps} fps).`, `${fps} fps ត្រូវការគម្រោងខ្ពស់ជាងនេះ (របស់អ្នក ${plan.maxFps} fps)។`, smallestPlan((p) => p.maxFps >= fps && p.tiers.includes(tier)));
  return ok;
};

export const checkProjectLimit = (planId: string | null | undefined, currentProjects: number): LimitCheck => {
  const plan = planOf(planId);
  if (plan.maxProjects === null || currentProjects < plan.maxProjects) return ok;
  return deny("projects", `The ${plan.name.en} plan allows ${plan.maxProjects} projects.`, `គម្រោង ${plan.name.km} អនុញ្ញាត ${plan.maxProjects} គម្រោងការងារ។`, smallestPlan((p) => p.maxProjects === null || p.maxProjects > currentProjects));
};

const AUTONOMY_RANK: Record<Autonomy, number> = { L1: 1, L2: 2, L3: 3 };
export const checkAutonomy = (planId: string | null | undefined, autonomy: Autonomy): LimitCheck => {
  const plan = planOf(planId);
  if (AUTONOMY_RANK[autonomy] <= AUTONOMY_RANK[plan.maxAutonomy]) return ok;
  return deny("autonomy", `Autopilot ${autonomy} needs the Pro plan or higher.`, `Autopilot ${autonomy} ត្រូវការគម្រោង Pro ឬខ្ពស់ជាង។`, "pro");
};
/** The autonomy a project may keep after a downgrade. */
export const clampAutonomy = (planId: string | null | undefined, autonomy: Autonomy): Autonomy =>
  AUTONOMY_RANK[autonomy] <= AUTONOMY_RANK[planOf(planId).maxAutonomy] ? autonomy : planOf(planId).maxAutonomy;

export const checkApiAccess = (planId: string | null | undefined): LimitCheck =>
  planOf(planId).api ? ok : deny("api", "API and MCP access need the Pro plan or higher.", "API និង MCP ត្រូវការគម្រោង Pro ឬខ្ពស់ជាង។", "pro");

export const checkSeats = (planId: string | null | undefined, members: number): LimitCheck => {
  const plan = planOf(planId);
  if (members < plan.seats) return ok;
  return deny("seats", `The ${plan.name.en} plan has ${plan.seats} seat(s).`, `គម្រោង ${plan.name.km} មាន ${plan.seats} កៅអី។`, smallestPlan((p) => p.seats > members));
};

export const WATERMARK_LAYER_ID = "kvaos_watermark";

/** Free plan: a small visible label on every frame, added on the server right before the render. */
export const applyWatermark = (doc: CompositionDoc): CompositionDoc => {
  const w = doc.width;
  const h = doc.height;
  const short = Math.min(w, h);
  const fontSize = Math.round(short * 0.03);
  const boxW = Math.round(fontSize * 13);
  const boxH = Math.round(fontSize * 1.8);
  const margin = Math.round(short * 0.025);
  return {
    ...doc,
    tracks: [
      ...doc.tracks.filter((t) => t.id !== WATERMARK_LAYER_ID),
      {
        id: WATERMARK_LAYER_ID,
        name: "Watermark",
        layers: [
          {
            id: WATERMARK_LAYER_ID,
            name: "Watermark",
            type: "text",
            startSec: 0,
            durationSec: doc.durationSec,
            box: { x: w - boxW - margin, y: h - boxH - margin, width: boxW, height: boxH },
            transform: { opacity: 0.7 },
            props: { text: "Davin · Free", fontSize, color: "#FFFFFF", fontWeight: 600, align: "right" },
          },
        ],
      },
    ],
  } as CompositionDoc;
};
