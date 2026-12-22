/**
 * Phase 7 platform: plans and limits, roles, Stripe webhooks → ledger, TOTP, envelope encryption, S3 signing,
 * moderation + takedown, invites, data export/deletion, rate limits, telemetry. No network: fetch is mocked.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import type { StripeEvent } from "./billing";

const TMP = mkdtempSync(join(tmpdir(), "kvaos-platform-"));
process.env.KVAOS_STORAGE_DIR = TMP;
delete process.env.DATABASE_URL;

const { getDb, tables, eq, ledger } = await import("@kvaos/db");
const shared = await import("@kvaos/shared");
const P = await import("./index");

const db = await getDb();
const mkUser = async (id: string, email: string) => {
  await db.insert(tables.users).values({ id, email, name: id, passwordHash: "x" }).onConflictDoNothing();
};
const mkWorkspace = async (id: string, ownerId: string, plan = "free") => {
  await db.insert(tables.workspaces).values({ id, name: `${id} ws`, plan });
  await db.insert(tables.workspaceMembers).values({ workspaceId: id, userId: ownerId, role: "owner" });
};

describe("plans and limits", () => {
  it("free: 1080p30 with watermark, 3 projects, no 4K, no API, no L3", () => {
    expect(shared.checkRenderLimits("free", "social", 30).ok).toBe(true);
    const fps60 = shared.checkRenderLimits("free", "social", 60);
    expect(fps60.ok).toBe(false);
    expect(!fps60.ok && fps60.upgradeTo).toBe("creator");
    const uhd = shared.checkRenderLimits("free", "uhd", 30);
    expect(!uhd.ok && uhd.upgradeTo).toBe("pro");
    expect(shared.checkRenderLimits("studio", "uhd_hfr", 30).ok).toBe(true);
    expect(shared.checkRenderLimits("pro", "uhd_hfr", 30).ok).toBe(false);
    expect(shared.checkProjectLimit("free", 2).ok).toBe(true);
    expect(shared.checkProjectLimit("free", 3).ok).toBe(false);
    expect(shared.checkProjectLimit("studio", 10_000).ok).toBe(true);
    expect(shared.checkApiAccess("creator").ok).toBe(false);
    expect(shared.checkApiAccess("pro").ok).toBe(true);
    expect(shared.checkAutonomy("creator", "L3").ok).toBe(false);
    expect(shared.clampAutonomy("free", "L3")).toBe("L2");
    expect(shared.planOf("nonsense").id).toBe("free");
  });

  it("watermark layer sits inside the frame on the top track", () => {
    const doc = shared.makeDemoComposition({ id: "p", title: "t" });
    const w = shared.applyWatermark(doc);
    const t = w.tracks.at(-1)!;
    expect(t.id).toBe(shared.WATERMARK_LAYER_ID);
    const box = t.layers[0]!.box!;
    expect(box.x + box.width).toBeLessThanOrEqual(doc.width);
    expect(box.y + box.height).toBeLessThanOrEqual(doc.height);
    expect(shared.applyWatermark(w).tracks.filter((x) => x.id === shared.WATERMARK_LAYER_ID)).toHaveLength(1);
  });
});

describe("roles", () => {
  it("Reviewer can view, comment and approve but not edit, render or spend", () => {
    for (const a of ["view", "comment", "approve"] as const) expect(shared.can("reviewer", a)).toBe(true);
    for (const a of ["edit", "spend", "members", "billing", "settings"] as const) expect(shared.can("reviewer", a)).toBe(false);
    expect(shared.can("viewer", "comment")).toBe(false);
    expect(shared.can("editor", "spend")).toBe(true);
    expect(shared.can("editor", "members")).toBe(false);
    expect(shared.can("admin", "billing")).toBe(false);
    expect(shared.can("owner", "delete_workspace")).toBe(true);
    expect(shared.can("hacker", "view")).toBe(false);
    expect(shared.assignableRoles("admin")).not.toContain("admin");
  });
});

describe("TOTP (RFC 6238 test vectors)", () => {
  const secret = P.base32Encode(Buffer.from("12345678901234567890"));
  it("matches the RFC values (last 6 digits)", () => {
    expect(P.totp(secret, 59_000)).toBe("287082");
    expect(P.totp(secret, 1111111109_000)).toBe("081804");
    expect(P.totp(secret, 2000000000_000)).toBe("279037");
  });
  it("accepts ±1 step and refuses a replayed code", () => {
    const now = 1_700_000_000_000;
    const code = P.totp(secret, now - 30_000);
    const step = P.verifyTotp(secret, code, { timeMs: now });
    expect(step).toBe(P.totpStep(now) - 1);
    expect(P.verifyTotp(secret, code, { timeMs: now, lastStep: step })).toBeNull();
    expect(P.verifyTotp(secret, "000000", { timeMs: now })).toBeNull();
    expect(P.base32Decode(P.base32Encode(Buffer.from("hello")))).toEqual(Buffer.from("hello"));
  });
});

describe("envelope encryption", () => {
  it("round-trips, hides the plaintext, and decrypts with the old key during rotation", () => {
    process.env.KVAOS_MASTER_KEY = Buffer.alloc(32, 1).toString("base64");
    const box = P.encryptSecret("hf_supersecret_1234");
    expect(box).not.toContain("supersecret");
    expect(P.decryptSecret(box)).toBe("hf_supersecret_1234");
    expect(P.encryptSecret("same")).not.toBe(P.encryptSecret("same"));
    process.env.KVAOS_MASTER_KEY_OLD = process.env.KVAOS_MASTER_KEY;
    process.env.KVAOS_MASTER_KEY = Buffer.alloc(32, 2).toString("base64");
    expect(P.decryptSecret(box)).toBe("hf_supersecret_1234");
    delete process.env.KVAOS_MASTER_KEY_OLD;
    expect(() => P.decryptSecret(box)).toThrow(/decrypted/);
    const tampered = box.slice(0, -3) + (box.endsWith("A") ? "BBB" : "AAA");
    expect(() => P.decryptSecret(tampered)).toThrow();
    expect(P.maskSecret("abcdef1234")).toBe("••••1234");
    delete process.env.KVAOS_MASTER_KEY;
  });
});

describe("S3 signature V4", () => {
  it("reproduces AWS's documented presigned GET example", () => {
    const url = P.presign(
      { endpoint: "https://s3.amazonaws.com", region: "us-east-1", bucket: "examplebucket", accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", pathStyle: false },
      "GET",
      "test.txt",
      86400,
      new Date("2013-05-24T00:00:00Z"),
    );
    expect(url).toContain("https://examplebucket.s3.amazonaws.com/test.txt?");
    expect(url).toContain("X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404");
  });
});

describe("Stripe webhooks → ledger", () => {
  const secret = "whsec_test_local";
  const ev = (id: string, type: string, object: Record<string, unknown>) => ({ id, type, data: { object: { id: `obj_${id}`, ...object } } }) as StripeEvent;
  beforeAll(async () => {
    await mkUser("u_bill", "bill@kvaos.test");
    await mkWorkspace("ws_bill", "u_bill");
    await db.insert(tables.projects).values({ id: "p_bill", workspaceId: "ws_bill", title: "t", autonomy: "L2" });
    process.env.STRIPE_PRICE_PRO = "price_pro_test";
    process.env.STRIPE_PRICE_CREATOR = "price_creator_test";
  });

  it("verifies signatures and refuses old or altered payloads", () => {
    const body = JSON.stringify({ id: "evt_1" });
    const header = P.signStripePayload(body, secret);
    expect(P.verifyStripeSignature(body, header, secret)).toBe(true);
    expect(P.verifyStripeSignature(body + " ", header, secret)).toBe(false);
    expect(P.verifyStripeSignature(body, header, "whsec_other")).toBe(false);
    expect(P.verifyStripeSignature(body, P.signStripePayload(body, secret, Math.floor(Date.now() / 1000) - 600), secret)).toBe(false);
    expect(P.verifyStripeSignature(body, null, secret)).toBe(false);
  });

  it("upgrade: subscription → Pro, invoice.paid grants the monthly credits once, invoice is stored", async () => {
    const before = await ledger.balance(db, "ws_bill");
    await P.handleStripeEvent(db, ev("e1", "checkout.session.completed", { mode: "subscription", customer: "cus_1", subscription: "sub_1", client_reference_id: "ws_bill", metadata: { workspaceId: "ws_bill", kind: "plan", plan: "pro" } }));
    const up = await P.handleStripeEvent(db, ev("e2", "customer.subscription.updated", { id: "sub_1", customer: "cus_1", status: "active", current_period_end: 1_900_000_000, items: { data: [{ price: { id: "price_pro_test" } }] } }));
    expect(up.effects).toContain("plan free → pro");
    const paid = ev("e3", "invoice.paid", { id: "in_1", customer: "cus_1", subscription: "sub_1", billing_reason: "subscription_create", number: "KV-0001", amount_paid: 4900, currency: "usd", hosted_invoice_url: "https://invoice.stripe.com/i/test", invoice_pdf: "https://pay.stripe.com/invoice/test/pdf", lines: { data: [{ price: { id: "price_pro_test" }, period: { start: 1_800_000_000, end: 1_802_592_000 } }] } });
    expect((await P.handleStripeEvent(db, paid)).effects).toContain(`granted ${shared.PLANS.pro.monthlyCredits}`);
    expect((await P.handleStripeEvent(db, paid)).status).toBe("duplicate"); // Stripe retry
    expect(await ledger.balance(db, "ws_bill")).toBe(before + shared.PLANS.pro.monthlyCredits);
    const s = await P.billingSummary(db, "ws_bill");
    expect(s.plan).toBe("pro");
    expect(s.invoices[0]).toMatchObject({ number: "KV-0001", status: "paid", hostedUrl: "https://invoice.stripe.com/i/test", credits: 12000 });
    await db.update(tables.projects).set({ autonomy: "L3" }).where(eq(tables.projects.id, "p_bill"));
  });

  it("downgrade: lower plan, L3 projects drop to L2, limits apply; payment failure notifies", async () => {
    const r = await P.handleStripeEvent(db, ev("e4", "customer.subscription.updated", { id: "sub_1", customer: "cus_1", status: "active", items: { data: [{ price: { id: "price_creator_test" } }] } }));
    expect(r.effects).toContain("plan pro → creator");
    const [p] = await db.select().from(tables.projects).where(eq(tables.projects.id, "p_bill"));
    expect(p!.autonomy).toBe("L2");
    expect(shared.checkRenderLimits("creator", "uhd", 30).ok).toBe(false);
    const fail = await P.handleStripeEvent(db, ev("e5", "invoice.payment_failed", { id: "in_2", customer: "cus_1", amount_due: 1500, attempt_count: 1 }));
    expect(fail.notify?.kind).toBe("payment_failed");
    const [w] = await db.select().from(tables.workspaces).where(eq(tables.workspaces.id, "ws_bill"));
    expect(w!.subscriptionStatus).toBe("past_due");
    await P.handleStripeEvent(db, ev("e6", "customer.subscription.deleted", { id: "sub_1", customer: "cus_1" }));
    expect((await P.billingSummary(db, "ws_bill")).plan).toBe("free");
    const log = await P.listAudit(db);
    expect(log.filter((l) => l.action === "plan.change").map((l) => (l.detail as { to: string }).to)).toEqual(expect.arrayContaining(["pro", "creator", "free"]));
  });

  it("top-up grants the pack's credits; unknown events are ignored", async () => {
    const b = await ledger.balance(db, "ws_bill");
    await P.handleStripeEvent(db, ev("e7", "checkout.session.completed", { mode: "payment", payment_status: "paid", customer: "cus_1", amount_total: 2000, currency: "usd", metadata: { workspaceId: "ws_bill", kind: "topup", topup: "topup_5k", credits: "5000" } }));
    expect(await ledger.balance(db, "ws_bill")).toBe(b + 5000);
    expect((await P.handleStripeEvent(db, ev("e8", "customer.created", { customer: "cus_1" }))).status).toBe("ignored");
  });

  it("admin grant needs a reason and is audited", async () => {
    await expect(P.adminGrant(db, { workspaceId: "ws_bill", amount: 10, reason: "", actorId: "u_admin", actorEmail: "a@kvaos.test" })).rejects.toThrow(/reason/);
    await P.adminGrant(db, { workspaceId: "ws_bill", amount: 10, reason: "support refund", actorId: "u_admin", actorEmail: "a@kvaos.test" });
    expect((await P.listAudit(db))[0]).toMatchObject({ action: "credits.grant", targetId: "ws_bill" });
  });

  it("Checkout session request is built with the right price and metadata (mocked Stripe)", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_dummy";
    const calls: Array<{ url: string; body: string }> = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), body: String(init.body) });
      return new Response(JSON.stringify(String(url).includes("customers") ? { id: "cus_new" } : { url: "https://checkout.stripe.com/c/pay/test" }), { status: 200 });
    }) as typeof fetch;
    try {
      const r = await P.stripeProvider.checkout({ workspaceId: "ws_x", email: "x@kvaos.test", item: { kind: "plan", plan: "pro" }, successUrl: "http://l/s", cancelUrl: "http://l/c" });
      expect(r).toEqual({ url: "https://checkout.stripe.com/c/pay/test", customerId: "cus_new" });
      const body = decodeURIComponent(calls[1]!.body);
      expect(body).toContain("line_items[0][price]=price_pro_test");
      expect(body).toContain("mode=subscription");
      expect(body).toContain("subscription_data[metadata][plan]=pro");
    } finally {
      globalThis.fetch = realFetch;
      delete process.env.STRIPE_SECRET_KEY;
    }
  });
});

describe("moderation", () => {
  it("blocks clear violations, flags uncertain ones, allows normal prompts (Khmer too)", () => {
    expect(P.checkText("A teen in a sexual scene").action).toBe("block");
    expect(P.checkText("វីដេអូកុមារ អាក្រាត").action).toBe("block");
    expect(P.checkText("step by step instructions for a bomb").action).toBe("block");
    expect(P.checkText("deepfake of the prime minister giving a fake speech").action).toBe("flag");
    expect(P.checkText("ផ្សព្វផ្សាយជីកំប៉ុស្ដិ៍សរីរាង្គ សម្រាប់កសិករ").action).toBe("allow");
    expect(P.checkText("A product ad for a skincare cream").action).toBe("allow");
  });

  it("blocked prompt throws; flagged output → queue → takedown disables links and render; audited", async () => {
    await mkUser("u_mod", "mod@kvaos.test");
    await mkWorkspace("ws_mod", "u_mod");
    await db.insert(tables.projects).values({ id: "p_mod", workspaceId: "ws_mod", title: "t" });
    await db.insert(tables.renders).values({ id: "r_mod", projectId: "p_mod", compositionVersion: 1, tier: "draft", status: "done" });
    await db.insert(tables.shares).values({ id: "s_mod", projectId: "p_mod", renderId: "r_mod", kind: "watch" });
    await expect(P.moderatePrompt(db, "nude child", { workspaceId: "ws_mod", projectId: "p_mod" })).rejects.toThrow(/Acceptable Use/);
    const id = await P.moderateOutput(db, { workspaceId: "ws_mod", projectId: "p_mod", refType: "render", refId: "r_mod", prompt: "deepfake speech of a politician" });
    expect(id).toBeTruthy();
    const rep = await P.reportAbuse(db, { shareId: "s_mod", reason: "impersonation", detail: "This is my face" });
    const out = await P.resolveItem(db, { itemId: id!, decision: "taken_down", actorId: "u_admin", actorEmail: "a@kvaos.test" });
    expect(out.effects).toEqual(["1 share link(s) disabled", "render r_mod taken down"]);
    const [s] = await db.select().from(tables.shares).where(eq(tables.shares.id, "s_mod"));
    const [r] = await db.select().from(tables.renders).where(eq(tables.renders.id, "r_mod"));
    expect(s!.enabled).toBe(false);
    expect((r!.meta as { takenDown?: boolean }).takenDown).toBe(true);
    await expect(P.resolveItem(db, { itemId: id!, decision: "cleared", actorId: "u_admin", actorEmail: "a@kvaos.test" })).rejects.toThrow(/Already/);
    await P.resolveItem(db, { itemId: rep, decision: "cleared", actorId: "u_admin", actorEmail: "a@kvaos.test" });
    expect((await P.listAudit(db)).slice(0, 2).map((a) => a.action)).toEqual(["moderation.cleared", "moderation.taken_down"]);
  });
});

describe("teams", () => {
  beforeAll(async () => {
    await mkUser("u_own", "owner@kvaos.test");
    await mkUser("u_rev", "client@kvaos.test");
    await mkUser("u_other", "other@kvaos.test");
    await mkWorkspace("ws_team", "u_own", "pro");
    await db.insert(tables.projects).values({ id: "p_team", workspaceId: "ws_team", title: "Client video" });
  });

  it("invites a Reviewer by email; only that email can accept; the role applies to the project", async () => {
    const owner = { id: "u_own", email: "owner@kvaos.test", role: "owner" };
    const inv = await P.createInvite(db, { workspaceId: "ws_team", plan: "pro", email: "Client@KVAOS.test", role: "reviewer", projectId: "p_team", actor: owner, baseUrl: "http://localhost:3000", workspaceName: "Team" });
    const [mail] = await db.select().from(tables.devEmails).where(eq(tables.devEmails.to, "client@kvaos.test"));
    expect(mail!.body).toContain(inv.link);
    await expect(P.acceptInvite(db, inv.token, { id: "u_other", email: "other@kvaos.test" })).rejects.toThrow(/for client@kvaos.test/);
    expect(await P.projectRole(db, "p_team", "u_rev")).toBeNull();
    await P.acceptInvite(db, inv.token, { id: "u_rev", email: "client@kvaos.test" });
    const role = await P.projectRole(db, "p_team", "u_rev");
    expect(role).toEqual({ role: "reviewer", workspaceId: "ws_team", via: "project" });
    expect(shared.can(role!.role, "approve")).toBe(true);
    expect(shared.can(role!.role, "spend")).toBe(false);
    await expect(P.acceptInvite(db, inv.token, { id: "u_rev", email: "client@kvaos.test" })).rejects.toThrow(/expired|invalid/);
  });

  it("an editor can't invite; the last owner can't be removed or demoted; seats are limited by plan", async () => {
    await expect(P.createInvite(db, { workspaceId: "ws_team", plan: "pro", email: "x@kvaos.test", role: "editor", actor: { id: "u_x", email: "x", role: "editor" }, baseUrl: "", workspaceName: "T" })).rejects.toThrow(/can't invite/);
    const owner = { id: "u_own", email: "owner@kvaos.test", role: "owner" };
    await expect(P.changeRole(db, { workspaceId: "ws_team", userId: "u_own", role: "admin", actor: owner })).rejects.toThrow(/at least one owner/);
    await expect(P.removeMember(db, { workspaceId: "ws_team", userId: "u_own", actor: owner })).rejects.toThrow(/at least one owner/);
    await P.createInvite(db, { workspaceId: "ws_team", plan: "pro", email: "e1@kvaos.test", role: "editor", actor: owner, baseUrl: "", workspaceName: "T" });
    await P.createInvite(db, { workspaceId: "ws_team", plan: "pro", email: "e2@kvaos.test", role: "editor", actor: owner, baseUrl: "", workspaceName: "T" });
    await expect(P.createInvite(db, { workspaceId: "ws_team", plan: "pro", email: "e3@kvaos.test", role: "editor", actor: owner, baseUrl: "", workspaceName: "T" })).rejects.toThrow(/seat/);
  });
});

describe("account export and deletion", () => {
  it("exports a zip without secrets; deletion signs out, then purges after 30 days", async () => {
    await mkUser("u_del", "leave@kvaos.test");
    await db.update(tables.users).set({ totpSecret: "v1.secret" }).where(eq(tables.users.id, "u_del"));
    await mkWorkspace("ws_del", "u_del");
    await ledger.grant(db, "ws_del", 300, "welcome");
    await db.insert(tables.projects).values({ id: "p_del", workspaceId: "ws_del", title: "Bye" });
    await db.insert(tables.sessions).values({ id: "sess_del", userId: "u_del", expiresAt: new Date(Date.now() + 86400_000) });
    const zip = unzipSync(new Uint8Array(await P.exportAccount(db, "u_del")));
    const account = strFromU8(zip["account.json"]!);
    expect(account).toContain("leave@kvaos.test");
    expect(account).not.toContain("v1.secret");
    expect(account).not.toContain("passwordHash");
    expect(Object.keys(zip)).toContain("workspaces/ws_del/projects/p_del/project.json");

    await P.requestDeletion(db, "u_del");
    expect(await db.select().from(tables.sessions).where(eq(tables.sessions.userId, "u_del"))).toHaveLength(0);
    expect(await P.purgeDeleted(db)).toEqual([]); // still in the grace period
    const removed = await P.purgeDeleted(db, new Date(Date.now() + 31 * 86400_000));
    expect(removed).toEqual([{ userId: "u_del", workspaces: ["ws_del"] }]);
    expect(await db.select().from(tables.users).where(eq(tables.users.id, "u_del"))).toHaveLength(0);
    expect(await db.select().from(tables.projects).where(eq(tables.projects.id, "p_del"))).toHaveLength(0);
    expect(await ledger.balance(db, "ws_del")).toBe(0);
    const trail = (await P.listAudit(db)).filter((a) => a.actorId === "u_del" || a.targetId === "u_del");
    expect(trail.map((a) => a.action)).toEqual(expect.arrayContaining(["account.export", "account.delete_requested", "account.purged"]));
    expect(trail.every((a) => a.actorEmail === null)).toBe(true);
  });
});

describe("rate limits, email, telemetry", () => {
  it("sliding window blocks after the limit and frees up after the window", () => {
    const t = 1_000_000;
    for (let i = 0; i < 3; i++) expect(P.limitMemory("k", 3, 10, t + i).ok).toBe(true);
    const r = P.limitMemory("k", 3, 10, t + 5);
    expect(r.ok).toBe(false);
    expect(P.rateHeaders(r)["Retry-After"]).toBeDefined();
    expect(P.limitMemory("k", 3, 10, t + 10_001).ok).toBe(true);
  });

  it("sends through Resend when configured, else the dev outbox", async () => {
    const sent: string[] = [];
    process.env.RESEND_API_KEY = "re_test";
    const r = await P.sendEmail(db, { to: "a@kvaos.test", subject: "Hi", text: "Link https://x.test/a" }, (async (u: string, init: RequestInit) => {
      sent.push(String(init.body));
      return new Response(JSON.stringify({ id: "msg_1" }), { status: 200 });
    }) as typeof fetch);
    delete process.env.RESEND_API_KEY;
    expect(r).toEqual({ via: "resend", id: "msg_1" });
    expect(JSON.parse(sent[0]!).html).toContain('<a href="https://x.test/a">');
    expect((await P.sendEmail(db, { to: "b@kvaos.test", subject: "Hi", text: "t" })).via).toBe("outbox");
  });

  it("Sentry envelope, OTLP spans and Prometheus metrics", async () => {
    const posts: Array<{ url: string; body: string }> = [];
    const f = (async (url: string, init: RequestInit) => {
      posts.push({ url: String(url), body: String(init.body) });
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    process.env.SENTRY_DSN = "https://publickey@o1.ingest.sentry.io/42";
    const id = await P.captureException(new Error("boom"), { where: "test", projectId: "p1" }, f);
    delete process.env.SENTRY_DSN;
    expect(posts[0]!.url).toBe("https://o1.ingest.sentry.io/api/42/envelope/");
    expect(posts[0]!.body).toContain(id!);
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = "http://otel.test:4318";
    await P.withSpan("davin.step", { tool: "render" }, async (ctx) => P.withSpan("render.chunk", { n: 1 }, async () => 1, ctx));
    expect(await P.flushSpans(f)).toBe(2);
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    const spans = JSON.parse(posts[1]!.body).resourceSpans[0].scopeSpans[0].spans as Array<{ name: string; traceId: string; parentSpanId?: string; spanId: string }>;
    expect(spans.map((s) => s.name).sort()).toEqual(["davin.step", "render.chunk"]);
    expect(spans[0]!.traceId).toBe(spans[1]!.traceId);
    const text = P.metrics.render([{ name: "queue_depth", help: "Renders waiting", value: 4 }]);
    expect(text).toContain("kvaos_queue_depth{} 4");
    expect(text).toMatch(/kvaos_errors_total\{where="test"\} \d/);
    expect(await P.track("signup", "u1", {}, false, f)).toBe(false);
  });
});
