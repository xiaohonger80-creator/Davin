import { existsSync, mkdirSync } from "node:fs";
import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq, getDb, inArray, lte, newId, tables } from "@kvaos/db";
import { projectRoot } from "../project";
import { listSources } from "../research/evidence";
import { extractCover } from "../delivery/package";
import { notify } from "../notify";

/**
 * Publishing (Phase 6) through the platforms' official APIs: YouTube Data API v3 (resumable upload), TikTok Content
 * Posting API (FILE_UPLOAD), Facebook Pages (Graph video upload). Rules:
 *  - Davin and MCP clients can only prepare a draft. A signed-in person approves each post in the app; only then does
 *    it upload. Nothing is retried or re-posted without a new approval.
 *  - Account tokens come from .env (added by the user); they are never shown, logged or stored in the database.
 */

export const PLATFORMS = ["youtube", "tiktok", "facebook"] as const;
export type Platform = (typeof PLATFORMS)[number];
export type Privacy = "private" | "unlisted" | "public";
export type PublishRequest = { title: string; description: string; tags: string[]; privacy: Privacy; scheduledAt?: string | null; coverAtSec?: number; includeSources?: boolean };
export type UploadInput = { file: string; cover?: string; title: string; description: string; tags: string[]; privacy: Privacy; scheduledAt?: Date | null };
export type UploadResult = { externalId: string; url: string | null; note?: string };
export type PublishDeps = { fetch?: typeof fetch; env?: Record<string, string | undefined>; now?: () => Date };

const env = (d: PublishDeps) => d.env ?? process.env;
const f = (d: PublishDeps) => d.fetch ?? fetch;

/** Which platforms have credentials in .env (presence only, values never leave this function). */
export const publishAccounts = (d: PublishDeps = {}) => {
  const e = env(d);
  return {
    youtube: !!(e.YOUTUBE_ACCESS_TOKEN || (e.YOUTUBE_CLIENT_ID && e.YOUTUBE_CLIENT_SECRET && e.YOUTUBE_REFRESH_TOKEN)),
    tiktok: !!e.TIKTOK_ACCESS_TOKEN,
    facebook: !!(e.FACEBOOK_PAGE_ID && e.FACEBOOK_PAGE_TOKEN),
  } satisfies Record<Platform, boolean>;
};

const failOn = async (r: Response, what: string) => {
  if (r.ok) return r;
  let detail = "";
  try {
    const j = (await r.json()) as { error?: { message?: string; code?: string } | string };
    detail = typeof j.error === "string" ? j.error : (j.error?.message ?? j.error?.code ?? "");
  } catch {
    // no JSON body
  }
  throw new Error(`${what}: HTTP ${r.status}${detail ? ` — ${detail}` : ""}`.slice(0, 500));
};

/* ---------------- YouTube ---------------- */

const youtubeToken = async (d: PublishDeps) => {
  const e = env(d);
  if (e.YOUTUBE_CLIENT_ID && e.YOUTUBE_CLIENT_SECRET && e.YOUTUBE_REFRESH_TOKEN) {
    const r = await failOn(
      await f(d)("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: e.YOUTUBE_CLIENT_ID, client_secret: e.YOUTUBE_CLIENT_SECRET, refresh_token: e.YOUTUBE_REFRESH_TOKEN, grant_type: "refresh_token" }),
      }),
      "YouTube sign-in",
    );
    return ((await r.json()) as { access_token: string }).access_token;
  }
  if (e.YOUTUBE_ACCESS_TOKEN) return e.YOUTUBE_ACCESS_TOKEN;
  throw new Error("YouTube is not connected: add YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET and YOUTUBE_REFRESH_TOKEN to .env.");
};

/** YouTube forbids < and > in titles and descriptions; titles ≤ 100 characters, descriptions ≤ 5000 bytes. */
const ytClean = (s: string, max: number) => {
  let out = s.replace(/[<>]/g, "");
  while (Buffer.byteLength(out) > max) out = out.slice(0, -1);
  return out;
};

export const uploadYoutube = async (u: UploadInput, d: PublishDeps = {}): Promise<UploadResult> => {
  const token = await youtubeToken(d);
  const auth = { Authorization: `Bearer ${token}` };
  const size = (await stat(u.file)).size;
  // A scheduled video must be private until publishAt.
  const status = u.scheduledAt ? { privacyStatus: "private", publishAt: u.scheduledAt.toISOString(), selfDeclaredMadeForKids: false } : { privacyStatus: u.privacy, selfDeclaredMadeForKids: false };
  const meta = { snippet: { title: ytClean(u.title, 100), description: ytClean(u.description, 5000), tags: u.tags.slice(0, 30), categoryId: "22" }, status };
  const init = await failOn(
    await f(d)("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": "video/*", "X-Upload-Content-Length": String(size) },
      body: JSON.stringify(meta),
    }),
    "YouTube upload start",
  );
  const location = init.headers.get("location");
  if (!location) throw new Error("YouTube upload start: no upload URL returned.");
  const put = await failOn(await f(d)(location, { method: "PUT", headers: { ...auth, "Content-Type": "video/*", "Content-Length": String(size) }, body: await openAsBlob(u.file) }), "YouTube upload");
  const video = (await put.json()) as { id: string };
  let note: string | undefined;
  if (u.cover && existsSync(u.cover)) {
    const r = await f(d)(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(video.id)}`, { method: "POST", headers: { ...auth, "Content-Type": "image/jpeg" }, body: await openAsBlob(u.cover) });
    if (!r.ok) note = `Video uploaded; the cover was not set (HTTP ${r.status}; custom thumbnails need a verified channel).`;
  }
  return { externalId: video.id, url: `https://youtu.be/${video.id}`, note };
};

/* ---------------- TikTok ---------------- */

const MB = 1024 * 1024;
/** TikTok chunk rules: 5–64 MB chunks, the last may be up to 128 MB; files under 5 MB go in one chunk. */
export const tiktokChunks = (size: number) => {
  if (size <= 64 * MB) return { chunkSize: size, count: 1 };
  const chunkSize = 10 * MB;
  return { chunkSize, count: Math.floor(size / chunkSize) };
};

export const uploadTiktok = async (u: UploadInput, d: PublishDeps = {}): Promise<UploadResult> => {
  const token = env(d).TIKTOK_ACCESS_TOKEN;
  if (!token) throw new Error("TikTok is not connected: add TIKTOK_ACCESS_TOKEN to .env.");
  const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8" };
  const size = (await stat(u.file)).size;
  const { chunkSize, count } = tiktokChunks(size);
  // Apps that TikTok has not audited may only post privately (SELF_ONLY).
  const privacy_level = u.privacy === "public" ? "PUBLIC_TO_EVERYONE" : "SELF_ONLY";
  const caption = [u.title, u.tags.map((t) => `#${t.replace(/^#/, "")}`).join(" ")].filter(Boolean).join(" ").slice(0, 2200);
  const init = await failOn(
    await f(d)("https://open.tiktokapis.com/v2/post/publish/video/init/", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ post_info: { title: caption, privacy_level, disable_comment: false, disable_duet: false, disable_stitch: false, video_cover_timestamp_ms: 1000 }, source_info: { source: "FILE_UPLOAD", video_size: size, chunk_size: chunkSize, total_chunk_count: count } }),
    }),
    "TikTok upload start",
  );
  const { data } = (await init.json()) as { data: { publish_id: string; upload_url: string } };
  const blob = await openAsBlob(u.file);
  for (let i = 0; i < count; i++) {
    const start = i * chunkSize;
    const end = i === count - 1 ? size : start + chunkSize;
    await failOn(await f(d)(data.upload_url, { method: "PUT", headers: { "Content-Type": "video/mp4", "Content-Range": `bytes ${start}-${end - 1}/${size}`, "Content-Length": String(end - start) }, body: blob.slice(start, end) }), `TikTok upload part ${i + 1}/${count}`);
  }
  // Processing is asynchronous; one status read gives the post id when it is already done.
  let postId: string | undefined;
  const s = await f(d)("https://open.tiktokapis.com/v2/post/publish/status/fetch/", { method: "POST", headers: auth, body: JSON.stringify({ publish_id: data.publish_id }) });
  if (s.ok) postId = ((await s.json()) as { data?: { publicaly_available_post_id?: (string | number)[] } }).data?.publicaly_available_post_id?.[0]?.toString();
  const user = env(d).TIKTOK_USERNAME;
  return {
    externalId: postId ?? data.publish_id,
    url: postId && user ? `https://www.tiktok.com/@${user}/video/${postId}` : null,
    note: postId ? undefined : "Uploaded; TikTok is still processing it. It appears in your TikTok profile (private until TikTok audits the app).",
  };
};

/* ---------------- Facebook Page ---------------- */

export const uploadFacebook = async (u: UploadInput, d: PublishDeps = {}): Promise<UploadResult> => {
  const e = env(d);
  if (!e.FACEBOOK_PAGE_ID || !e.FACEBOOK_PAGE_TOKEN) throw new Error("Facebook is not connected: add FACEBOOK_PAGE_ID and FACEBOOK_PAGE_TOKEN to .env.");
  const form = new FormData();
  form.set("access_token", e.FACEBOOK_PAGE_TOKEN);
  form.set("title", u.title.slice(0, 255));
  form.set("description", [u.description, u.tags.map((t) => `#${t.replace(/^#/, "")}`).join(" ")].filter(Boolean).join("\n\n"));
  if (u.scheduledAt) {
    form.set("published", "false");
    form.set("scheduled_publish_time", String(Math.floor(u.scheduledAt.getTime() / 1000)));
  } else if (u.privacy !== "public") {
    form.set("published", "false"); // kept unpublished on the Page for a private/unlisted test
  }
  form.set("source", await openAsBlob(u.file), "video.mp4");
  if (u.cover && existsSync(u.cover)) form.set("thumb", await openAsBlob(u.cover), "cover.jpg");
  const r = await failOn(await f(d)(`https://graph-video.facebook.com/v21.0/${encodeURIComponent(e.FACEBOOK_PAGE_ID)}/videos`, { method: "POST", body: form }), "Facebook upload");
  const { id } = (await r.json()) as { id: string };
  return { externalId: id, url: `https://www.facebook.com/${e.FACEBOOK_PAGE_ID}/videos/${id}` };
};

const UPLOADERS: Record<Platform, (u: UploadInput, d: PublishDeps) => Promise<UploadResult>> = { youtube: uploadYoutube, tiktok: uploadTiktok, facebook: uploadFacebook };
/** TikTok's API has no scheduling, so TikTok posts wait here until their time. */
const NATIVE_SCHEDULE: Record<Platform, boolean> = { youtube: true, tiktok: false, facebook: true };

/* ---------------- drafts, approval, publishing ---------------- */

/** Description with the hashtags and the bibliography of downloaded sources (as the video cites them). */
export const buildDescription = async (projectId: string, req: Pick<PublishRequest, "description" | "tags" | "includeSources">) => {
  const parts = [req.description.trim()];
  if (req.includeSources !== false) {
    const src = await listSources(projectId);
    if (src.length) parts.push(`ប្រភព / Sources:\n${src.map((s) => `[${s.id}] ${s.title}${s.publisher ? ` — ${s.publisher}` : ""}${s.publishedAt ? ` (${s.publishedAt})` : ""} ${s.url}`).join("\n")}`);
  }
  if (req.tags.length) parts.push(req.tags.map((t) => `#${t.replace(/^#/, "").replace(/\s+/g, "")}`).join(" "));
  return parts.filter(Boolean).join("\n\n");
};

/** Creates a draft that waits for a person's approval. Davin and MCP clients stop here. */
export const preparePublication = async (projectId: string, platform: Platform, renderId: string, req: PublishRequest, by: string) => {
  const db = await getDb();
  const [r] = await db.select().from(tables.renders).where(and(eq(tables.renders.id, renderId), eq(tables.renders.projectId, projectId)));
  if (!r || r.status !== "done" || !r.outputPath) throw new Error("The render is not finished.");
  if (req.scheduledAt && Number.isNaN(Date.parse(req.scheduledAt))) throw new Error("scheduledAt must be an ISO date-time.");
  const description = await buildDescription(projectId, req);
  const id = newId("pub");
  await db.insert(tables.publications).values({
    id,
    projectId,
    renderId,
    platform,
    status: "awaiting_approval",
    request: { ...req, description, tags: req.tags, preparedBy: by },
    scheduledAt: req.scheduledAt ? new Date(req.scheduledAt) : null,
  });
  return { id, platform, status: "awaiting_approval", title: req.title, description, scheduledAt: req.scheduledAt ?? null };
};

export const listPublications = async (projectId: string) =>
  (await getDb()).select().from(tables.publications).where(eq(tables.publications.projectId, projectId)).orderBy(desc(tables.publications.createdAt));

const setPub = async (id: string, v: Partial<typeof tables.publications.$inferInsert>) => (await getDb()).update(tables.publications).set({ ...v, updatedAt: new Date() }).where(eq(tables.publications.id, id));

/** Uploads an approved publication. Never call without an approval record. */
export const runPublication = async (id: string, d: PublishDeps = {}) => {
  const db = await getDb();
  const [p] = await db.select().from(tables.publications).where(eq(tables.publications.id, id));
  if (!p) throw new Error("Publication not found.");
  if (!p.approvedBy || !p.approvedAt) throw new Error("This post has not been approved.");
  if (!["approved", "scheduled"].includes(p.status)) throw new Error(`This post is ${p.status}.`);
  const [render] = await db.select().from(tables.renders).where(eq(tables.renders.id, p.renderId));
  const [project] = await db.select().from(tables.projects).where(eq(tables.projects.id, p.projectId));
  if (!render?.outputPath || !project) throw new Error("The render file is missing.");
  const req = p.request as PublishRequest;
  const file = join(projectRoot(p.projectId), "renders", render.outputPath);
  const coverDir = join(projectRoot(p.projectId), "publish");
  mkdirSync(coverDir, { recursive: true });
  const cover = join(coverDir, `${p.id}.jpg`);
  await setPub(id, { status: "publishing", error: null });
  try {
    if (!existsSync(cover)) await extractCover(file, req.coverAtSec ?? 1, cover).catch(() => {});
    const now = (d.now ?? (() => new Date()))();
    const scheduledAt = p.scheduledAt && p.scheduledAt > now && NATIVE_SCHEDULE[p.platform as Platform] ? p.scheduledAt : null;
    const out = await UPLOADERS[p.platform as Platform]({ file, cover, title: req.title, description: req.description, tags: req.tags, privacy: req.privacy, scheduledAt }, d);
    await setPub(id, { status: "published", resultUrl: out.url, externalId: out.externalId, error: out.note ?? null });
    await notify({ workspaceId: project.workspaceId, projectId: p.projectId, kind: "published", title: `📣 ${p.platform}: “${req.title}”${scheduledAt ? ` (scheduled ${scheduledAt.toISOString()})` : ""}`, body: [out.url, out.note].filter(Boolean).join("\n"), link: `/app/p/${p.projectId}/export` }).catch(() => {});
    return { ...out, status: "published" as const, scheduledAt };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 1000);
    await setPub(id, { status: "failed", error: msg });
    await notify({ workspaceId: project.workspaceId, projectId: p.projectId, kind: "publish_failed", title: `⚠️ ${p.platform}: “${req.title}” was not published`, body: msg, link: `/app/p/${p.projectId}/export` }).catch(() => {});
    throw e;
  }
};

/** A signed-in person approves one post. Publishes now, or at its time (TikTok waits in the queue). */
export const approvePublication = async (projectId: string, id: string, userId: string, d: PublishDeps = {}) => {
  const db = await getDb();
  const [p] = await db.select().from(tables.publications).where(and(eq(tables.publications.id, id), eq(tables.publications.projectId, projectId)));
  if (!p) throw new Error("Publication not found.");
  if (p.status !== "awaiting_approval") throw new Error(`This post is already ${p.status}.`);
  if (!publishAccounts(d)[p.platform as Platform]) throw new Error(`${p.platform} is not connected. Add its keys to .env first.`);
  const now = (d.now ?? (() => new Date()))();
  const waitHere = !!p.scheduledAt && p.scheduledAt > now && !NATIVE_SCHEDULE[p.platform as Platform];
  await setPub(id, { status: waitHere ? "scheduled" : "approved", approvedBy: userId, approvedAt: now });
  if (waitHere) return { status: "scheduled" as const, scheduledAt: p.scheduledAt };
  return runPublication(id, d);
};

export const cancelPublication = async (projectId: string, id: string) => {
  const db = await getDb();
  const [p] = await db.select().from(tables.publications).where(and(eq(tables.publications.id, id), eq(tables.publications.projectId, projectId)));
  if (!p) throw new Error("Publication not found.");
  if (!["awaiting_approval", "scheduled"].includes(p.status)) throw new Error(`A ${p.status} post cannot be cancelled here.`);
  await setPub(id, { status: "cancelled" });
};

/** Approved posts whose time has come (TikTok scheduling). Called on a timer by the web server. */
export const runDuePublications = async (d: PublishDeps = {}) => {
  const now = (d.now ?? (() => new Date()))();
  const due = await (await getDb()).select({ id: tables.publications.id }).from(tables.publications).where(and(inArray(tables.publications.status, ["scheduled"]), lte(tables.publications.scheduledAt, now)));
  const out: { id: string; ok: boolean }[] = [];
  for (const p of due) out.push({ id: p.id, ok: await runPublication(p.id, d).then(() => true, () => false) });
  return out;
};
