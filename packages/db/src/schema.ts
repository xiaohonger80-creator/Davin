import { pgTable, text, timestamp, integer, jsonb, boolean, bigint, real, primaryKey, index } from "drizzle-orm/pg-core";

/** Phase 1 tables (master prompt §6 + §18.7 subset). Later phases add their own. */

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull().default(""),
  passwordHash: text("password_hash").notNull(),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  locale: text("locale").notNull().default("km"),
  isAdmin: boolean("is_admin").notNull().default(false),
  /** TOTP secret, encrypted with the master key (lib/crypto). */
  totpSecret: text("totp_secret"),
  totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
  totpLastStep: bigint("totp_last_step", { mode: "number" }),
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  onboardedAt: timestamp("onboarded_at", { withTimezone: true }),
  useCase: text("use_case"),
  deleteRequestedAt: timestamp("delete_requested_at", { withTimezone: true }),
  /** Account lockout (migration 8): failed sign-ins in the current window, and when the lock ends. */
  failedLogins: integer("failed_logins").notNull().default(0),
  firstFailedAt: timestamp("first_failed_at", { withTimezone: true }),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(), // sha256 of the cookie token
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  /** When this session passed the 2FA check (required for /admin). */
  mfaAt: timestamp("mfa_at", { withTimezone: true }),
  /** Active workspace for members of more than one. */
  workspaceId: text("workspace_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const emailTokens = pgTable("email_tokens", {
  id: text("id").primaryKey(), // sha256 of the token
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  purpose: text("purpose").notNull(), // "verify" | "magic"
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
});

/** Local stand-in for Mailpit: emails are stored here and shown at /dev/mailbox. */
export const devEmails = pgTable("dev_emails", {
  id: text("id").primaryKey(),
  to: text("to").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const workspaces = pgTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** Phase 4 budget guard: paid generation per day, and parallel generation jobs. */
  dailyCapCredits: integer("daily_cap_credits").notNull().default(500),
  maxConcurrency: integer("max_concurrency").notNull().default(2),
  /** Phase 7 billing: free | creator | pro | studio. Limits are enforced on the server (packages/shared/src/plans.ts). */
  plan: text("plan").notNull().default("free"),
  billingProvider: text("billing_provider"),
  customerId: text("customer_id"),
  subscriptionId: text("subscription_id"),
  subscriptionStatus: text("subscription_status"),
  currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  suspendedReason: text("suspended_reason"),
  /** Migration 9: opt-in to let other workspaces' Davin learn from this workspace's video structures (never content). */
  shareLessons: boolean("share_lessons").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("owner"),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);

export const projects = pgTable(
  "projects",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    aspect: text("aspect").notNull().default("16:9"),
    fps: integer("fps").notNull().default(30),
    language: text("language").notNull().default("km"),
    status: text("status").notNull().default("draft"),
    autonomy: text("autonomy").notNull().default("L2"),
    budgetCredits: integer("budget_credits").notNull().default(0),
    /** Current version (undo/redo move it; a new edit after undo branches from it). */
    headVersion: integer("head_version"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("projects_ws_idx").on(t.workspaceId)],
);

export const assets = pgTable(
  "assets",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // video | image | audio
    path: text("path").notNull(), // relative to the project's assets/ folder; used as "asset:<path>"
    originalName: text("original_name").notNull(),
    mime: text("mime").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    meta: jsonb("meta").notNull().default({}), // ffprobe: duration, width, height, fps, codec, audio
    thumbPath: text("thumb_path"),
    /** Generated assets: { jobId, model, prompt, seed, inputs, costCredits, nodeId, shotId, presets }. */
    provenance: jsonb("provenance"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("assets_project_idx").on(t.projectId)],
);

/** Versioned Composition JSON (the timeline). The highest version is current. */
export const compositions = pgTable(
  "compositions",
  {
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    doc: jsonb("doc").notNull(),
    createdBy: text("created_by").notNull().default("user"),
    /** The version this one was made from (undo goes back to it). */
    parentVersion: integer("parent_version"),
    /** Readable description of the edit, e.g. "Cut 3 fillers, −2.4 s". */
    summary: text("summary").notNull().default(""),
    diff: jsonb("diff"),
    snapshotName: text("snapshot_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.version] })],
);

/** Code layers stored for a project (source of layers/<id>.tsx). */
export const layers = pgTable("layers", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  componentPath: text("component_path").notNull(),
  codeHash: text("code_hash").notNull(),
  templateId: text("template_id"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const renders = pgTable(
  "renders",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    compositionVersion: integer("composition_version").notNull(),
    tier: text("tier").notNull(),
    status: text("status").notNull().default("queued"), // queued | rendering | done | failed
    stage: text("stage"),
    progress: real("progress").notNull().default(0),
    outputPath: text("output_path"),
    probe: jsonb("probe"),
    error: text("error"),
    seconds: real("seconds"),
    etaSec: real("eta_sec"),
    meta: jsonb("meta").notNull().default({}),
    options: jsonb("options").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("renders_project_idx").on(t.projectId)],
);

/** Append-only credits ledger (used from Phase 4). */
export const creditsLedger = pgTable("credits_ledger", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // grant | hold | capture | release | refund | adjust
  /** Signed effect on the balance: grant +, hold −, release +, capture −, refund +, adjust ±. Balance = SUM(amount). */
  amount: integer("amount").notNull(),
  reason: text("reason").notNull().default(""),
  refId: text("ref_id"),
  projectId: text("project_id"),
  jobId: text("job_id"),
  modelId: text("model_id"),
  agent: text("agent"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/* ---------------- Phase 2: Davin ---------------- */

export const agentRuns = pgTable(
  "agent_runs",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    prompt: text("prompt").notNull(),
    // running | waiting_approval | done | failed | stopped
    status: text("status").notNull().default("running"),
    /** Full model conversation (Anthropic message params). Saved after every step, so a run can resume. */
    transcript: jsonb("transcript").notNull().default([]),
    error: text("error"),
    cost: real("cost").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("agent_runs_project_idx").on(t.projectId)],
);

/** What the user sees in the chat panel (separate from the raw model transcript). */
export const chatMessages = pgTable(
  "chat_messages",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    runId: text("run_id"),
    role: text("role").notNull(), // user | davin | system
    kind: text("kind").notNull().default("text"), // text | status | plan | delivery | error
    body: jsonb("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("chat_messages_project_idx").on(t.projectId, t.createdAt)],
);

export const plans = pgTable("plans", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  runId: text("run_id"),
  plan: jsonb("plan").notNull(),
  status: text("status").notNull().default("proposed"), // proposed | approved | rejected | superseded
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const planNodes = pgTable(
  "plan_nodes",
  {
    planId: text("plan_id").notNull().references(() => plans.id, { onDelete: "cascade" }),
    nodeId: text("node_id").notNull(),
    status: text("status").notNull().default("pending"), // pending | running | done | failed | skipped
    result: jsonb("result"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.planId, t.nodeId] })],
);

export const sources = pgTable(
  "sources",
  {
    id: text("id").notNull(), // S01, S02 … per project
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    publisher: text("publisher").notNull().default(""),
    url: text("url").notNull(),
    finalUrl: text("final_url").notNull(),
    publishedAt: text("published_at"),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull().defaultNow(),
    tier: text("tier").notNull(),
    fileType: text("file_type").notNull(),
    localPath: text("local_path").notNull(),
    textPath: text("text_path").notNull(),
    sha256: text("sha256").notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull(),
    language: text("language").notNull().default(""),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.id] })],
);

export const claims = pgTable(
  "claims",
  {
    id: text("id").notNull(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    status: text("status").notNull(),
    note: text("note"),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.id] })],
);

export const claimSources = pgTable("claim_sources", {
  projectId: text("project_id").notNull(),
  claimId: text("claim_id").notNull(),
  sourceId: text("source_id").notNull(),
  quote: text("quote").notNull(),
  location: text("location").notNull(),
});

/** Workspace memory: lasting preferences Davin saves (never secrets or other people's data). */
export const memories = pgTable("memories", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  /** workspace (brand, voice, caption style…) | project (this video's decisions) | skill (what worked: models, presets, pacing). */
  scope: text("scope").notNull().default("workspace"),
  projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
  /** pref | brand | voice | caption_style | model_score | preset | pacing | fact | decision */
  kind: text("kind").notNull().default("pref"),
  key: text("key").notNull(),
  value: text("value").notNull(),
  /** Local text embedding (hashed n-grams) for recall; pgvector in production. */
  embedding: jsonb("embedding"),
  uses: integer("uses").notNull().default(0),
  meta: jsonb("meta").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const qcReports = pgTable(
  "qc_reports",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    version: integer("version"),
    variantId: text("variant_id"),
    rules: jsonb("rules").notNull().default([]),
    findings: jsonb("findings").notNull().default([]),
    fixed: jsonb("fixed").notNull().default([]),
    loops: integer("loops").notNull().default(0),
    passed: boolean("passed").notNull().default(false),
    measured: jsonb("measured").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("qc_reports_project_idx").on(t.projectId, t.createdAt)],
);

/** Variants: sibling composition branches in one project (they share its assets). */
export const variants = pgTable(
  "variants",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    headVersion: integer("head_version").notNull(),
    note: text("note").notNull().default(""),
    active: boolean("active").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("variants_project_idx").on(t.projectId, t.createdAt)],
);

export const featureFlags = pgTable("feature_flags", {
  key: text("key").primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
});

/** Frame-accurate review comments on the timeline. */
export const comments = pgTable(
  "comments",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    author: text("author").notNull().default(""),
    atSec: real("at_sec").notNull(),
    frame: integer("frame").notNull(),
    text: text("text").notNull(),
    resolved: boolean("resolved").notNull().default(false),
    shareId: text("share_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("comments_project_idx").on(t.projectId, t.atSec)],
);

/** Per-user editor preferences (panel layout, zoom, …). */
export const userPrefs = pgTable(
  "user_prefs",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: jsonb("value").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);
/* ---------------- Phase 4: generation ---------------- */

export const genJobs = pgTable(
  "gen_jobs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
    shotId: text("shot_id"),
    nodeId: text("node_id"),
    agent: text("agent").notNull().default("davin"),
    modelId: text("model_id").notNull(),
    adapter: text("adapter").notNull(),
    providerJobId: text("provider_job_id"),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    status: text("status").notNull().default("queued"), // queued | running | succeeded | failed
    progress: real("progress").notNull().default(0),
    request: jsonb("request").notNull(),
    outputs: jsonb("outputs"),
    error: text("error"),
    errorKind: text("error_kind"),
    estimateCredits: integer("estimate_credits").notNull().default(0),
    costCredits: integer("cost_credits"),
    attempts: integer("attempts").notNull().default(0),
    assetId: text("asset_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("gen_jobs_project_idx").on(t.projectId, t.createdAt), index("gen_jobs_model_idx").on(t.modelId, t.updatedAt)],
);

export const modelOverrides = pgTable("model_overrides", {
  modelId: text("model_id").primaryKey(),
  patch: jsonb("patch").notNull(),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const entities = pgTable(
  "entities",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: text("project_id"),
    type: text("type").notNull(), // character | product | location | voice | style
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** [{ path, view }] files under the workspace library (front, side, three_quarter, product, logo, voice, style…). */
    refs: jsonb("refs").notNull().default([]),
    /** outfit, styleLock, palette, voice settings, face similarity results… */
    meta: jsonb("meta").notNull().default({}),
    personBased: boolean("person_based").notNull().default(false),
    consentId: text("consent_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("entities_ws_idx").on(t.workspaceId, t.type)],
);

export const consents = pgTable("consents", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  entityId: text("entity_id"),
  subjectName: text("subject_name").notNull(),
  recordingPath: text("recording_path").notNull(),
  recordingSha256: text("recording_sha256").notNull(),
  statement: text("statement").notNull(),
  scope: jsonb("scope").notNull().default(["face", "voice"]),
  givenByUserId: text("given_by_user_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

export const shots = pgTable(
  "shots",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    title: text("title").notNull().default(""),
    prompt: text("prompt").notNull(),
    dialogue: text("dialogue").notNull().default(""),
    durationSec: real("duration_sec").notNull().default(4),
    aspect: text("aspect").notNull().default("16:9"),
    cameraPreset: text("camera_preset"),
    vfxPreset: text("vfx_preset"),
    entityIds: jsonb("entity_ids").notNull().default([]),
    preference: text("preference").notNull().default("balanced"),
    imageModel: text("image_model"),
    videoModel: text("video_model"),
    keyframeAssetId: text("keyframe_asset_id"),
    clipAssetId: text("clip_asset_id"),
    variants: jsonb("variants").notNull().default([]),
    status: text("status").notNull().default("draft"), // draft | generating | ready | failed
    approved: boolean("approved").notNull().default(false),
    costCredits: integer("cost_credits").notNull().default(0),
    error: text("error"),
    meta: jsonb("meta").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("shots_project_idx").on(t.projectId, t.idx)],
);
/* ---------------- Phase 6 ---------------- */

const ts = (n: string) => timestamp(n, { withTimezone: true });

/** Prepared media (upscaled / interpolated / constant-fps / 48 kHz audio), keyed by (asset hash, op, fps, size). */
export const mediaCache = pgTable("media_cache", {
  key: text("key").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  assetId: text("asset_id").notNull(),
  path: text("path").notNull(),
  op: text("op").notNull(),
  meta: jsonb("meta").notNull().default({}),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const deliveries = pgTable("deliveries", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  renderId: text("render_id").notNull(),
  files: jsonb("files").notNull().default([]),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Watch pages (/v/:id) and review links (/review/:id). The id is the unguessable token. */
export const shares = pgTable("shares", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  renderId: text("render_id"),
  kind: text("kind").notNull(), // watch | review
  enabled: boolean("enabled").notNull().default(true),
  createdBy: text("created_by"),
  expiresAt: ts("expires_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const reviewDecisions = pgTable("review_decisions", {
  id: text("id").primaryKey(),
  /** Review link decisions have a share; in-app decisions by a Reviewer have projectId + userId. */
  shareId: text("share_id").references(() => shares.id, { onDelete: "cascade" }),
  projectId: text("project_id"),
  userId: text("user_id"),
  decision: text("decision").notNull(), // approve | changes
  name: text("name").notNull().default(""),
  note: text("note").notNull().default(""),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const publications = pgTable("publications", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  renderId: text("render_id").notNull(),
  platform: text("platform").notNull(), // youtube | tiktok | facebook
  status: text("status").notNull().default("draft"), // draft | approved | publishing | published | failed
  request: jsonb("request").notNull().default({}),
  approvedBy: text("approved_by"),
  approvedAt: ts("approved_at"),
  scheduledAt: ts("scheduled_at"),
  resultUrl: text("result_url"),
  externalId: text("external_id"),
  error: text("error"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const notifications = pgTable("notifications", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: text("user_id"),
  projectId: text("project_id"),
  kind: text("kind").notNull(), // plan_ready | render_done | render_failed | budget_80 | comment | review | published
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  link: text("link"),
  channels: jsonb("channels").notNull().default([]),
  readAt: ts("read_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const notifySettings = pgTable("notify_settings", {
  userId: text("user_id").primaryKey(),
  email: boolean("email").notNull().default(true),
  telegramChatId: text("telegram_chat_id"),
  kinds: jsonb("kinds").notNull().default({}),
});

/** Workspace API keys for the MCP server. Only a SHA-256 hash is stored; the key is shown once. */
export const apiKeys = pgTable("api_keys", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  hash: text("hash").notNull().unique(),
  createdBy: text("created_by"),
  lastUsedAt: ts("last_used_at"),
  /** Migration 9: MCP clientInfo.name from the agent's last initialize (e.g. claude-ai, openai-mcp, gemini-cli). */
  lastClient: text("last_client"),
  revokedAt: ts("revoked_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});
/* ---------------- Phase 7: launch ---------------- */

export const invites = pgTable("invites", {
  id: text("id").primaryKey(), // sha256 of the token
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: text("role").notNull(),
  /** Set for a per-project invite (guest on one project). */
  projectId: text("project_id"),
  invitedBy: text("invited_by"),
  expiresAt: ts("expires_at").notNull(),
  acceptedAt: ts("accepted_at"),
  acceptedBy: text("accepted_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const projectMembers = pgTable(
  "project_members",
  {
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] })],
);

/** Every payment webhook event, stored once (its id is the provider's event id), so a retry is never applied twice. */
export const billingEvents = pgTable("billing_events", {
  id: text("id").primaryKey(),
  provider: text("provider").notNull(),
  type: text("type").notNull(),
  workspaceId: text("workspace_id"),
  payload: jsonb("payload").notNull(),
  status: text("status").notNull().default("processed"),
  error: text("error"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const invoices = pgTable("invoices", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  number: text("number"),
  status: text("status").notNull(), // paid | open | failed | void
  kind: text("kind").notNull().default("subscription"), // subscription | topup
  amountCents: integer("amount_cents").notNull().default(0),
  currency: text("currency").notNull().default("usd"),
  credits: integer("credits").notNull().default(0),
  hostedUrl: text("hosted_url"),
  pdfUrl: text("pdf_url"),
  periodStart: ts("period_start"),
  periodEnd: ts("period_end"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Read-only record of every admin action and money movement (UPDATE/DELETE refused by a trigger). */
export const auditLog = pgTable("audit_log", {
  id: text("id").primaryKey(),
  actorId: text("actor_id"),
  actorEmail: text("actor_email"),
  action: text("action").notNull(),
  targetType: text("target_type"),
  targetId: text("target_id"),
  workspaceId: text("workspace_id"),
  detail: jsonb("detail").notNull().default({}),
  ip: text("ip"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const moderationItems = pgTable("moderation_items", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id"),
  projectId: text("project_id"),
  kind: text("kind").notNull(), // prompt | output | consent | report
  refType: text("ref_type"), // render | asset | share | job | consent
  refId: text("ref_id"),
  text: text("text").notNull().default(""),
  reason: text("reason").notNull().default(""),
  score: real("score").notNull().default(0),
  status: text("status").notNull().default("open"), // open | cleared | taken_down
  reporter: text("reporter"),
  resolvedBy: text("resolved_by"),
  resolvedAt: ts("resolved_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Bring-your-own provider keys, envelope-encrypted (lib/crypto). Never logged, never sent to the browser. */
export const workspaceSecrets = pgTable("workspace_secrets", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  ciphertext: text("ciphertext").notNull(),
  last4: text("last4").notNull().default(""),
  createdBy: text("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
});
/* ---------------- Migration 9: what Davin learned from finished videos ---------------- */

export const lessons = pgTable("lessons", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  projectId: text("project_id").notNull().unique().references(() => projects.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  /** Who built most of it: davin | user | claude | chatgpt | gemini | groq | cursor | agent */
  source: text("source").notNull(),
  /** Raw MCP client name when an outside agent built it. */
  client: text("client"),
  contributors: jsonb("contributors").notNull().default({}),
  aspect: text("aspect").notNull(),
  durationSec: real("duration_sec").notNull(),
  /** Title / plan summary: visible to this workspace only. */
  topic: text("topic").notNull().default(""),
  structure: jsonb("structure").notNull(),
  skeleton: jsonb("skeleton").notNull(),
  signals: jsonb("signals").notNull().default({}),
  score: real("score").notNull().default(0),
  embedding: jsonb("embedding"),
  shared: boolean("shared").notNull().default(false),
  hidden: boolean("hidden").notNull().default(false),
  uses: integer("uses").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});