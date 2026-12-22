import type { BetaContentBlock, BetaMessageParam, DavinModel, ModelTurn } from "./model";

/**
 * Rehearsal Davin: a fixed script instead of Claude, so the whole Davin flow (prompt → plan → approve → edit →
 * render → delivery package → download) can be tested end to end with no API key and no cost.
 * It is only used when KVAOS_DAVIN_REHEARSAL=1 (test servers); the app says "rehearsal" in every reply.
 *
 * Script (chosen from what already happened in the conversation, so it survives the approval pause):
 *   plan_video → (wait for approval) → timeline_edit (background colour) → render_final draft → deliver_package → done.
 */
const calledTools = (messages: BetaMessageParam[]): string[] =>
  messages
    .filter((m) => m.role === "assistant" && Array.isArray(m.content))
    .flatMap((m) => (m.content as Array<{ type: string; name?: string }>).filter((b) => b.type === "tool_use").map((b) => b.name!));

const lastToolResult = (messages: BetaMessageParam[]): { ok?: boolean; data?: Record<string, unknown>; error?: string } | null => {
  const last = messages[messages.length - 1];
  if (!last || last.role !== "user" || !Array.isArray(last.content)) return null;
  const r = (last.content as Array<{ type: string; content?: unknown }>).find((b) => b.type === "tool_result");
  if (!r) return null;
  const c = r.content as string | Array<{ type: string; text?: string }>;
  try {
    return JSON.parse(typeof c === "string" ? c : c.find((x) => x.type === "text")?.text ?? "{}");
  } catch {
    return null;
  }
};

let seq = 0;
const call = (name: string, input: Record<string, unknown>) => ({ type: "tool_use", id: `toolu_rehearsal_${Date.now()}_${++seq}`, name, input }) as unknown as BetaContentBlock;
const say = (text: string) => ({ type: "text", text, citations: null }) as unknown as BetaContentBlock;

const PLAN = {
  recipe: ["template_edit"],
  summary_km: "(សាកល្បង) ប្ដូរពណ៌ផ្ទៃ ហើយចេញវីដេអូ Draft",
  summary_en: "(rehearsal) Change the background colour, then render a draft",
  deliverables: [{ aspect: "9:16", durationSec: 12, platform: "tiktok" }],
  nodes: [
    { id: "edit", agent: "editor", task: "Set the video background to Khmer blue", inputs: [], checkpoint: false, estimateCredits: 0 },
    { id: "render", agent: "publisher", task: "Render a draft and build the delivery package", inputs: ["edit"], checkpoint: false, estimateCredits: 0 },
  ],
  totalEstimateCredits: 0,
  assumptions: ["Rehearsal mode: no AI model is called."],
};

export const rehearsalModel = (): DavinModel => ({
  async next({ messages }): Promise<ModelTurn> {
    const done = calledTools(messages);
    const last = lastToolResult(messages);
    const turn = (content: BetaContentBlock[]): ModelTurn => ({
      content,
      stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn",
      usage: { input_tokens: 0, output_tokens: 0 },
      model: "rehearsal",
    });
    if (last && last.ok === false) return turn([say(`(rehearsal) A step failed: ${last.error ?? "unknown error"}`)]);
    if (!done.includes("plan_video")) return turn([say("(rehearsal) Here is the plan."), call("plan_video", { plan: PLAN })]);
    if (last?.data?.status === "waiting_for_user_approval") return turn([say("(rehearsal) ផែនការរួចរាល់ សូមអនុម័ត។ The plan is ready: please approve it.")]);
    if (!done.includes("timeline_edit")) return turn([call("timeline_edit", { ops: [{ op: "set_background", color: "#032EA1" }], summary: "Khmer blue background" })]);
    if (!done.includes("render_final")) return turn([call("render_final", { tier: "draft" })]);
    if (!done.includes("deliver_package")) return turn([call("deliver_package", {})]);
    return turn([say("(rehearsal) រួចរាល់! វីដេអូ និងកញ្ចប់ប្រគល់នៅទំព័រ Export។ Done: the video and package are on the Export page.")]);
  },
});

/** Only on dev/test servers: in production it also needs KVAOS_ALLOW_OUTBOX=1 (the same test-server switch as the dev mailbox). */
export const rehearsalEnabled = () =>
  process.env.KVAOS_DAVIN_REHEARSAL === "1" && (process.env.NODE_ENV !== "production" || process.env.KVAOS_ALLOW_OUTBOX === "1");
