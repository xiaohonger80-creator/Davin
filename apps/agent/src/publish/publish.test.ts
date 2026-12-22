import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const TMP = mkdtempSync(join(tmpdir(), "kvaos-pub-"));
process.env.KVAOS_STORAGE_DIR = TMP;
const { getDb, tables, eq } = await import("@kvaos/db");
const { makeDemoComposition } = await import("@kvaos/shared");
const { projectRoot, saveComposition } = await import("../project");
const pub = await import("./index");
const { notify, listNotifications, saveNotifySettings, markNotificationsRead } = await import("../notify");

let n = 0;
const setup = async () => {
  const db = await getDb();
  const ws = `ws_u${++n}`, pid = `prj_u${n}`, rid = `rnd_u${n}`, uid = `usr_u${n}`;
  await db.insert(tables.users).values({ id: uid, email: `u${n}@kvaos.test`, passwordHash: "x" });
  await db.insert(tables.workspaces).values({ id: ws, name: "t" });
  await db.insert(tables.workspaceMembers).values({ workspaceId: ws, userId: uid });
  await db.insert(tables.projects).values({ id: pid, workspaceId: ws, title: "Mekong" });
  const { version } = await saveComposition(pid, makeDemoComposition({ id: pid, title: "t" }), "test");
  const dir = join(projectRoot(pid), "renders");
  mkdirSync(dir, { recursive: true });
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", "-pix_fmt", "yuv420p", join(dir, `${rid}.mp4`)]);
  await db.insert(tables.renders).values({ id: rid, projectId: pid, compositionVersion: version, tier: "social", status: "done", outputPath: `${rid}.mp4` });
  await db.insert(tables.sources).values({ id: "S01", projectId: pid, title: "Mekong River Commission report", publisher: "MRC", url: "https://example.org/mrc.pdf", finalUrl: "https://example.org/mrc.pdf", publishedAt: "2024", tier: "official", fileType: "pdf", localPath: "x", textPath: "x", sha256: "0", bytes: 1 });
  return { ws, pid, rid, uid };
};

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
const mockFetch = (routes: [RegExp, (c: Call) => Response][]) => {
  const calls: Call[] = [];
  const fn = (async (input: string | URL, init: RequestInit = {}) => {
    const c: Call = { url: String(input), method: init.method ?? "GET", headers: Object.fromEntries(new Headers(init.headers).entries()), body: init.body };
    calls.push(c);
    const r = routes.find(([re]) => re.test(c.url));
    if (!r) return new Response("no route", { status: 404 });
    return r[1](c);
  }) as typeof fetch;
  return { fn, calls };
};
const json = (v: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(v), { status: 200, headers: { "Content-Type": "application/json", ...(init.headers as object) }, ...init });

beforeAll(async () => {
  await getDb("memory://");
});

describe("publishing needs a person's approval per post", () => {
  it("drafts include sources and hashtags; nothing uploads before approval; YouTube uploads after it", async () => {
    const { pid, rid, uid, ws } = await setup();
    const draft = await pub.preparePublication(pid, "youtube", rid, { title: "Mekong <live>", description: "A short film.", tags: ["Mekong", "ខ្មែរ"], privacy: "private" }, "davin");
    expect(draft.status).toBe("awaiting_approval");
    expect(draft.description).toContain("[S01] Mekong River Commission report — MRC (2024) https://example.org/mrc.pdf");
    expect(draft.description).toContain("#Mekong #ខ្មែរ");
    await expect(pub.runPublication(draft.id)).rejects.toThrow(/not been approved/);

    // No credentials → approval is refused and nothing is sent.
    const none = mockFetch([]);
    await expect(pub.approvePublication(pid, draft.id, uid, { fetch: none.fn, env: {} })).rejects.toThrow(/not connected/);
    expect(none.calls).toHaveLength(0);

    const m = mockFetch([
      [/upload\/youtube\/v3\/videos\?uploadType=resumable/, () => new Response(null, { status: 200, headers: { Location: "https://upload.example/session1" } })],
      [/upload\.example\/session1/, () => json({ id: "VID123" })],
      [/thumbnails\/set/, () => json({})],
    ]);
    const out = await pub.approvePublication(pid, draft.id, uid, { fetch: m.fn, env: { YOUTUBE_ACCESS_TOKEN: "test-token" } });
    expect(out).toMatchObject({ status: "published", url: "https://youtu.be/VID123" });
    const meta = JSON.parse(String(m.calls[0]!.body));
    expect(meta.snippet.title).toBe("Mekong live");
    expect(meta.status.privacyStatus).toBe("private");
    expect(m.calls[0]!.headers.authorization).toBe("Bearer test-token");
    expect(m.calls.map((c) => c.method)).toEqual(["POST", "PUT", "POST"]);
    const [row] = await (await getDb()).select().from(tables.publications).where(eq(tables.publications.id, draft.id));
    expect(row).toMatchObject({ status: "published", resultUrl: "https://youtu.be/VID123", approvedBy: uid });
    // Approval is per post: the same draft cannot be approved twice.
    await expect(pub.approvePublication(pid, draft.id, uid, { fetch: m.fn, env: { YOUTUBE_ACCESS_TOKEN: "t" } })).rejects.toThrow(/already published/);
    const notes = await listNotifications(ws, uid);
    expect(notes[0]).toMatchObject({ kind: "published" });
    expect(notes[0]!.body).toContain("https://youtu.be/VID123");
  }, 60_000);

  it("TikTok posts wait for their time in the queue, then upload in chunks", async () => {
    const { pid, rid, uid } = await setup();
    const at = new Date(Date.UTC(2027, 0, 1, 12));
    const draft = await pub.preparePublication(pid, "tiktok", rid, { title: "Mekong", description: "", tags: ["fyp"], privacy: "private", scheduledAt: at.toISOString() }, "davin");
    const m = mockFetch([
      [/post\/publish\/video\/init/, () => json({ data: { publish_id: "p_1", upload_url: "https://upload.tiktok.example/u1" } })],
      [/upload\.tiktok\.example/, () => new Response(null, { status: 201 })],
      [/status\/fetch/, () => json({ data: { status: "PUBLISH_COMPLETE", publicaly_available_post_id: [7001] } })],
    ]);
    const deps = { fetch: m.fn, env: { TIKTOK_ACCESS_TOKEN: "t", TIKTOK_USERNAME: "kvaos" }, now: () => new Date(Date.UTC(2026, 11, 22)) };
    expect(await pub.approvePublication(pid, draft.id, uid, deps)).toMatchObject({ status: "scheduled" });
    expect(m.calls).toHaveLength(0);
    expect(await pub.runDuePublications(deps)).toEqual([]);
    const later = { ...deps, now: () => new Date(Date.UTC(2027, 0, 1, 12, 1)) };
    expect(await pub.runDuePublications(later)).toEqual([{ id: draft.id, ok: true }]);
    const init = JSON.parse(String(m.calls[0]!.body));
    expect(init.post_info).toMatchObject({ title: "Mekong #fyp", privacy_level: "SELF_ONLY" });
    expect(init.source_info.total_chunk_count).toBe(1);
    expect(m.calls[1]!.headers["content-range"]).toMatch(/^bytes 0-\d+\/\d+$/);
    const [row] = await (await getDb()).select().from(tables.publications).where(eq(tables.publications.id, draft.id));
    expect(row).toMatchObject({ status: "published", resultUrl: "https://www.tiktok.com/@kvaos/video/7001" });
  }, 60_000);

  it("a failed Facebook upload is recorded and reported, not retried", async () => {
    const { pid, rid, uid, ws } = await setup();
    const draft = await pub.preparePublication(pid, "facebook", rid, { title: "Mekong", description: "d", tags: [], privacy: "public" }, "user");
    const m = mockFetch([[/graph-video\.facebook\.com/, () => json({ error: { message: "Invalid token" } }, { status: 400 })]]);
    await expect(pub.approvePublication(pid, draft.id, uid, { fetch: m.fn, env: { FACEBOOK_PAGE_ID: "123", FACEBOOK_PAGE_TOKEN: "t" } })).rejects.toThrow(/Facebook upload: HTTP 400 — Invalid token/);
    const form = m.calls[0]!.body as FormData;
    expect(form.get("title")).toBe("Mekong");
    expect(form.get("access_token")).toBe("t");
    expect(m.calls).toHaveLength(1);
    const [row] = await (await getDb()).select().from(tables.publications).where(eq(tables.publications.id, draft.id));
    expect(row!.status).toBe("failed");
    expect((await listNotifications(ws, uid))[0]).toMatchObject({ kind: "publish_failed" });
  }, 60_000);

  it("chunk plan follows TikTok's 5–64 MB rule", () => {
    const MB = 1024 * 1024;
    expect(pub.tiktokChunks(3 * MB)).toEqual({ chunkSize: 3 * MB, count: 1 });
    expect(pub.tiktokChunks(200 * MB)).toEqual({ chunkSize: 10 * MB, count: 20 });
    expect(pub.tiktokChunks(205 * MB).count).toBe(20); // the last chunk takes the remainder
  });
});

describe("notifications", () => {
  it("in-app always; email outbox unless turned off; Telegram when a chat id is saved; kinds can be muted", async () => {
    const { ws, uid } = await setup();
    const sent: string[] = [];
    const a = await notify({ workspaceId: ws, kind: "render_done", title: "Ready" }, { telegram: async (_c, t) => void sent.push(t) });
    expect(a.channels).toEqual(["app", "email"]);
    await saveNotifySettings(uid, { telegramChatId: "42", kinds: { comment: false } });
    const b = await notify({ workspaceId: ws, kind: "budget_80", title: "80 % of today's budget used" }, { telegram: async (_c, t) => void sent.push(t) });
    expect(b.channels).toEqual(["app", "email", "telegram"]);
    expect(sent).toEqual(["80 % of today's budget used"]);
    const c = await notify({ workspaceId: ws, kind: "comment", title: "muted" }, { telegram: async () => void sent.push("x") });
    expect(c.channels).toEqual(["app"]);
    const mails = await (await getDb()).select().from(tables.devEmails).where(eq(tables.devEmails.to, `u${n}@kvaos.test`));
    expect(mails.map((m) => m.subject)).toEqual(["[Davin] Ready", "[Davin] 80 % of today's budget used"]);
    expect((await listNotifications(ws, uid)).filter((x) => !x.readAt)).toHaveLength(3);
    await markNotificationsRead(ws);
    expect((await listNotifications(ws, uid)).filter((x) => !x.readAt)).toHaveLength(0);
  });
});
