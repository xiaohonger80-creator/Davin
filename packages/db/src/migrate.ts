import { MIGRATION_7 } from "./migration7";
import { MIGRATION_8 } from "./migration8";
import { MIGRATION_9 } from "./migration9";

/**
 * Idempotent SQL migrations. Kept as plain SQL so they run the same on PGlite (local)
 * and real Postgres (production). Add new steps at the end; never edit old ones.
 */
export const MIGRATIONS: Array<{ id: number; sql: string; down?: string }> = [
  {
    id: 1,
    sql: `
CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY, email text NOT NULL UNIQUE, name text NOT NULL DEFAULT '',
  password_hash text NOT NULL, email_verified_at timestamptz, locale text NOT NULL DEFAULT 'km',
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS sessions (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS email_tokens (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL, expires_at timestamptz NOT NULL, used_at timestamptz);
CREATE TABLE IF NOT EXISTS dev_emails (
  id text PRIMARY KEY, "to" text NOT NULL, subject text NOT NULL, body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS workspaces (
  id text PRIMARY KEY, name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'owner', PRIMARY KEY (workspace_id, user_id));
CREATE TABLE IF NOT EXISTS projects (
  id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title text NOT NULL, aspect text NOT NULL DEFAULT '16:9', fps integer NOT NULL DEFAULT 30,
  language text NOT NULL DEFAULT 'km', status text NOT NULL DEFAULT 'draft',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS projects_ws_idx ON projects(workspace_id);
CREATE TABLE IF NOT EXISTS assets (
  id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind text NOT NULL, path text NOT NULL, original_name text NOT NULL, mime text NOT NULL,
  size_bytes bigint NOT NULL, meta jsonb NOT NULL DEFAULT '{}', thumb_path text,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS assets_project_idx ON assets(project_id);
CREATE TABLE IF NOT EXISTS compositions (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, version integer NOT NULL,
  doc jsonb NOT NULL, created_by text NOT NULL DEFAULT 'user',
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (project_id, version));
CREATE TABLE IF NOT EXISTS layers (
  id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  component_path text NOT NULL, code_hash text NOT NULL, template_id text,
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS renders (
  id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  composition_version integer NOT NULL, tier text NOT NULL, status text NOT NULL DEFAULT 'queued',
  stage text, progress real NOT NULL DEFAULT 0, output_path text, probe jsonb, error text, seconds real,
  created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz);
CREATE INDEX IF NOT EXISTS renders_project_idx ON renders(project_id);
CREATE TABLE IF NOT EXISTS credits_ledger (
  id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind text NOT NULL, amount integer NOT NULL, reason text NOT NULL DEFAULT '', ref_id text,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS feature_flags (key text PRIMARY KEY, enabled boolean NOT NULL DEFAULT false);
`,
  },
  {
    // Phase 2: Davin runs, plans, chat, research evidence.
    id: 2,
    sql: `
ALTER TABLE projects ADD COLUMN IF NOT EXISTS autonomy text NOT NULL DEFAULT 'L2';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS budget_credits integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS agent_runs (
  id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  prompt text NOT NULL, status text NOT NULL DEFAULT 'running',
  transcript jsonb NOT NULL DEFAULT '[]', error text, cost real NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS agent_runs_project_idx ON agent_runs(project_id);
CREATE TABLE IF NOT EXISTS chat_messages (
  id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  run_id text, role text NOT NULL, kind text NOT NULL DEFAULT 'text', body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS chat_messages_project_idx ON chat_messages(project_id, created_at);
CREATE TABLE IF NOT EXISTS plans (
  id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  run_id text, plan jsonb NOT NULL, status text NOT NULL DEFAULT 'proposed',
  approved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS plan_nodes (
  plan_id text NOT NULL REFERENCES plans(id) ON DELETE CASCADE, node_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending', result jsonb, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (plan_id, node_id));
CREATE TABLE IF NOT EXISTS sources (
  id text NOT NULL, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title text NOT NULL, publisher text NOT NULL DEFAULT '', url text NOT NULL, final_url text NOT NULL,
  published_at text, retrieved_at timestamptz NOT NULL DEFAULT now(), tier text NOT NULL,
  file_type text NOT NULL, local_path text NOT NULL, text_path text NOT NULL, sha256 text NOT NULL,
  bytes bigint NOT NULL, language text NOT NULL DEFAULT '', PRIMARY KEY (project_id, id));
CREATE TABLE IF NOT EXISTS claims (
  id text NOT NULL, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  text text NOT NULL, status text NOT NULL, note text, PRIMARY KEY (project_id, id));
CREATE TABLE IF NOT EXISTS claim_sources (
  project_id text NOT NULL, claim_id text NOT NULL, source_id text NOT NULL,
  quote text NOT NULL, location text NOT NULL,
  FOREIGN KEY (project_id, claim_id) REFERENCES claims(project_id, id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS memories (
  id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key text NOT NULL, value text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, key));
`,
  },
  {
    // Phase 3: edit history (version tree + head pointer for undo/redo), snapshots, comments, editor prefs.
    id: 3,
    sql: `
ALTER TABLE compositions ADD COLUMN IF NOT EXISTS parent_version integer;
ALTER TABLE compositions ADD COLUMN IF NOT EXISTS summary text NOT NULL DEFAULT '';
ALTER TABLE compositions ADD COLUMN IF NOT EXISTS diff jsonb;
ALTER TABLE compositions ADD COLUMN IF NOT EXISTS snapshot_name text;
UPDATE compositions SET parent_version = version - 1 WHERE parent_version IS NULL AND version > 1;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS head_version integer;
CREATE TABLE IF NOT EXISTS comments (
  id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id text REFERENCES users(id) ON DELETE SET NULL, author text NOT NULL DEFAULT '',
  at_sec real NOT NULL, frame integer NOT NULL, text text NOT NULL,
  resolved boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS comments_project_idx ON comments(project_id, at_sec);
CREATE TABLE IF NOT EXISTS user_prefs (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, key text NOT NULL,
  value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, key));
`,
  },
  {
    // Phase 4: credits ledger details, generation jobs, model overrides, entity packs, consent, storyboard shots, provenance.
    id: 4,
    sql: `
ALTER TABLE credits_ledger ADD COLUMN IF NOT EXISTS project_id text REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE credits_ledger ADD COLUMN IF NOT EXISTS job_id text;
ALTER TABLE credits_ledger ADD COLUMN IF NOT EXISTS model_id text;
ALTER TABLE credits_ledger ADD COLUMN IF NOT EXISTS agent text;
CREATE INDEX IF NOT EXISTS credits_ledger_ws_idx ON credits_ledger(workspace_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS credits_ledger_job_kind ON credits_ledger(job_id, kind) WHERE job_id IS NOT NULL;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS daily_cap_credits integer NOT NULL DEFAULT 500;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS max_concurrency integer NOT NULL DEFAULT 2;
INSERT INTO credits_ledger (id, workspace_id, kind, amount, reason)
  SELECT 'led_seed_' || w.id, w.id, 'grant', 1000, 'Welcome credits (granted by seed)' FROM workspaces w
  WHERE NOT EXISTS (SELECT 1 FROM credits_ledger l WHERE l.workspace_id = w.id);
ALTER TABLE assets ADD COLUMN IF NOT EXISTS provenance jsonb;
CREATE TABLE IF NOT EXISTS gen_jobs (
  id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id text REFERENCES projects(id) ON DELETE CASCADE, shot_id text, node_id text,
  agent text NOT NULL DEFAULT 'davin', model_id text NOT NULL, adapter text NOT NULL, provider_job_id text,
  idempotency_key text NOT NULL UNIQUE, status text NOT NULL DEFAULT 'queued', progress real NOT NULL DEFAULT 0,
  request jsonb NOT NULL, outputs jsonb, error text, error_kind text,
  estimate_credits integer NOT NULL DEFAULT 0, cost_credits integer, attempts integer NOT NULL DEFAULT 0, asset_id text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz);
CREATE INDEX IF NOT EXISTS gen_jobs_project_idx ON gen_jobs(project_id, created_at);
CREATE INDEX IF NOT EXISTS gen_jobs_model_idx ON gen_jobs(model_id, updated_at);
CREATE TABLE IF NOT EXISTS model_overrides (
  model_id text PRIMARY KEY, patch jsonb NOT NULL, updated_by text, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS entities (
  id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id text REFERENCES projects(id) ON DELETE SET NULL, type text NOT NULL, name text NOT NULL,
  description text NOT NULL DEFAULT '', refs jsonb NOT NULL DEFAULT '[]', meta jsonb NOT NULL DEFAULT '{}',
  person_based boolean NOT NULL DEFAULT false, consent_id text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS entities_ws_idx ON entities(workspace_id, type);
CREATE TABLE IF NOT EXISTS consents (
  id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entity_id text REFERENCES entities(id) ON DELETE CASCADE, subject_name text NOT NULL,
  recording_path text NOT NULL, recording_sha256 text NOT NULL, statement text NOT NULL,
  scope jsonb NOT NULL DEFAULT '["face","voice"]', given_by_user_id text,
  created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz);
CREATE TABLE IF NOT EXISTS shots (
  id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, idx integer NOT NULL,
  title text NOT NULL DEFAULT '', prompt text NOT NULL, dialogue text NOT NULL DEFAULT '',
  duration_sec real NOT NULL DEFAULT 4, aspect text NOT NULL DEFAULT '16:9', camera_preset text, vfx_preset text,
  entity_ids jsonb NOT NULL DEFAULT '[]', preference text NOT NULL DEFAULT 'balanced', image_model text, video_model text,
  keyframe_asset_id text, clip_asset_id text, variants jsonb NOT NULL DEFAULT '[]', status text NOT NULL DEFAULT 'draft',
  approved boolean NOT NULL DEFAULT false, cost_credits integer NOT NULL DEFAULT 0, error text, meta jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS shots_project_idx ON shots(project_id, idx);
`,
  },
  {
    id: 5,
    sql: `
CREATE TABLE IF NOT EXISTS qc_reports (
  id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version integer, variant_id text, rules jsonb NOT NULL DEFAULT '[]', findings jsonb NOT NULL DEFAULT '[]',
  fixed jsonb NOT NULL DEFAULT '[]', loops integer NOT NULL DEFAULT 0, passed boolean NOT NULL DEFAULT false,
  measured jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS qc_reports_project_idx ON qc_reports(project_id, created_at);
CREATE TABLE IF NOT EXISTS variants (
  id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name text NOT NULL,
  head_version integer NOT NULL, note text NOT NULL DEFAULT '', active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS variants_project_idx ON variants(project_id, created_at);
ALTER TABLE memories ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'workspace';
ALTER TABLE memories ADD COLUMN IF NOT EXISTS project_id text REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE memories ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'pref';
ALTER TABLE memories ADD COLUMN IF NOT EXISTS embedding jsonb;
ALTER TABLE memories ADD COLUMN IF NOT EXISTS uses integer NOT NULL DEFAULT 0;
ALTER TABLE memories ADD COLUMN IF NOT EXISTS meta jsonb NOT NULL DEFAULT '{}';
ALTER TABLE memories ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE memories DROP CONSTRAINT IF EXISTS memories_workspace_id_key_key;
CREATE UNIQUE INDEX IF NOT EXISTS memories_scope_key ON memories(workspace_id, scope, (coalesce(project_id, '')), key);
`,
  },
  {
    id: 6,
    sql: `
ALTER TABLE renders ADD COLUMN IF NOT EXISTS eta_sec real;
ALTER TABLE renders ADD COLUMN IF NOT EXISTS meta jsonb NOT NULL DEFAULT '{}';
ALTER TABLE renders ADD COLUMN IF NOT EXISTS options jsonb NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS media_cache (
  key text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, asset_id text NOT NULL,
  path text NOT NULL, op text NOT NULL, meta jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS deliveries (
  id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, render_id text NOT NULL,
  files jsonb NOT NULL DEFAULT '[]', created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS shares (
  id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, render_id text,
  kind text NOT NULL, enabled boolean NOT NULL DEFAULT true, created_by text, expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS shares_project_idx ON shares(project_id);
ALTER TABLE comments ADD COLUMN IF NOT EXISTS share_id text;
CREATE TABLE IF NOT EXISTS review_decisions (
  id text PRIMARY KEY, share_id text NOT NULL REFERENCES shares(id) ON DELETE CASCADE, decision text NOT NULL,
  name text NOT NULL DEFAULT '', note text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS publications (
  id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, render_id text NOT NULL,
  platform text NOT NULL, status text NOT NULL DEFAULT 'draft', request jsonb NOT NULL DEFAULT '{}',
  approved_by text, approved_at timestamptz, scheduled_at timestamptz, result_url text, external_id text, error text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS publications_project_idx ON publications(project_id, created_at);
CREATE TABLE IF NOT EXISTS notifications (
  id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, user_id text,
  project_id text, kind text NOT NULL, title text NOT NULL, body text NOT NULL DEFAULT '', link text,
  channels jsonb NOT NULL DEFAULT '[]', read_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS notifications_ws_idx ON notifications(workspace_id, created_at);
CREATE TABLE IF NOT EXISTS notify_settings (
  user_id text PRIMARY KEY, email boolean NOT NULL DEFAULT true, telegram_chat_id text, kinds jsonb NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS api_keys (
  id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, name text NOT NULL,
  prefix text NOT NULL, hash text NOT NULL UNIQUE, created_by text, last_used_at timestamptz, revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
`,
  },
  MIGRATION_7,
  MIGRATION_8,
  MIGRATION_9,
];

export type Exec = { exec: (sql: string) => Promise<unknown>; query: <T>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }> };

const ensureTable = (pg: Exec) => pg.exec(`CREATE TABLE IF NOT EXISTS _migrations (id integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);

/** Each step runs in its own transaction, so a failed step leaves the database as it was before that step. */
export const runMigrations = async (pg: Exec) => {
  await ensureTable(pg);
  const done = new Set((await pg.query<{ id: number }>("SELECT id FROM _migrations")).rows.map((r) => r.id));
  const applied: number[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    await pg.exec("BEGIN");
    try {
      await pg.exec(m.sql);
      await pg.query("INSERT INTO _migrations (id) VALUES ($1)", [m.id]);
      await pg.exec("COMMIT");
    } catch (e) {
      await pg.exec("ROLLBACK");
      throw new Error(`Migration ${m.id} failed and was rolled back: ${(e as Error).message}`);
    }
    applied.push(m.id);
  }
  return applied;
};

/** Undo the newest applied migration (only steps that define `down`; older ones need the pre-deploy backup). */
export const rollbackLast = async (pg: Exec) => {
  await ensureTable(pg);
  const last = (await pg.query<{ id: number }>("SELECT max(id) AS id FROM _migrations")).rows[0]?.id;
  const m = MIGRATIONS.find((x) => x.id === last);
  if (!m) return null;
  if (!m.down) throw new Error(`Migration ${m.id} has no rollback script; restore the backup taken before the deploy.`);
  await pg.exec("BEGIN");
  try {
    await pg.exec(m.down);
    await pg.query("DELETE FROM _migrations WHERE id = $1", [m.id]);
    await pg.exec("COMMIT");
  } catch (e) {
    await pg.exec("ROLLBACK");
    throw e;
  }
  return m.id;
};

export const migrationStatus = async (pg: Exec) => {
  await ensureTable(pg);
  const done = new Set((await pg.query<{ id: number }>("SELECT id FROM _migrations")).rows.map((r) => r.id));
  return MIGRATIONS.map((m) => ({ id: m.id, applied: done.has(m.id), rollback: !!m.down }));
};
