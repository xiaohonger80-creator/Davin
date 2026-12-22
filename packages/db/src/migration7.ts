/**
 * Migration 7 (Phase 7: launch). Plans and billing, teams and invites, admin (2FA, suspend), audit log,
 * moderation, encrypted workspace keys, data deletion, and Postgres row-level security.
 *
 * Money and audit rows are append-only: a trigger refuses UPDATE/DELETE on credits_ledger and audit_log.
 * The only exception is the account purge job, which sets `SET LOCAL kvaos.purge = 'on'` inside its transaction\n * (it deletes the purged workspace's rows and blanks the person's email in old audit rows).
 */
export const MIGRATION_7 = {
  id: 7,
  sql: `
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS plan text NOT NULL DEFAULT 'free';
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS billing_provider text;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS customer_id text;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS subscription_id text;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS subscription_status text;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS current_period_end timestamptz;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS suspended_at timestamptz;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS suspended_reason text;
CREATE UNIQUE INDEX IF NOT EXISTS workspaces_customer_idx ON workspaces(customer_id) WHERE customer_id IS NOT NULL;

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step bigint;
ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarded_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS use_case text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS delete_requested_at timestamptz;
-- Accounts that existed before onboarding was added are treated as onboarded.
UPDATE users SET onboarded_at = created_at WHERE onboarded_at IS NULL;

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS mfa_at timestamptz;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS workspace_id text;

CREATE TABLE IF NOT EXISTS invites (
  id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email text NOT NULL, role text NOT NULL, project_id text REFERENCES projects(id) ON DELETE CASCADE,
  invited_by text, expires_at timestamptz NOT NULL, accepted_at timestamptz, accepted_by text,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS invites_ws_idx ON invites(workspace_id, created_at);

CREATE TABLE IF NOT EXISTS project_members (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id));

ALTER TABLE review_decisions ALTER COLUMN share_id DROP NOT NULL;
ALTER TABLE review_decisions ADD COLUMN IF NOT EXISTS project_id text REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE review_decisions ADD COLUMN IF NOT EXISTS user_id text;

CREATE TABLE IF NOT EXISTS billing_events (
  id text PRIMARY KEY, provider text NOT NULL, type text NOT NULL, workspace_id text,
  payload jsonb NOT NULL, status text NOT NULL DEFAULT 'processed', error text,
  created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS invoices (
  id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider text NOT NULL, number text, status text NOT NULL, kind text NOT NULL DEFAULT 'subscription',
  amount_cents integer NOT NULL DEFAULT 0, currency text NOT NULL DEFAULT 'usd', credits integer NOT NULL DEFAULT 0,
  hosted_url text, pdf_url text, period_start timestamptz, period_end timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS invoices_ws_idx ON invoices(workspace_id, created_at);

CREATE TABLE IF NOT EXISTS audit_log (
  id text PRIMARY KEY, actor_id text, actor_email text, action text NOT NULL,
  target_type text, target_id text, workspace_id text, detail jsonb NOT NULL DEFAULT '{}', ip text,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS audit_log_time_idx ON audit_log(created_at);

CREATE TABLE IF NOT EXISTS moderation_items (
  id text PRIMARY KEY, workspace_id text, project_id text, kind text NOT NULL,
  ref_type text, ref_id text, text text NOT NULL DEFAULT '', reason text NOT NULL DEFAULT '',
  score real NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'open', reporter text,
  resolved_by text, resolved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS moderation_status_idx ON moderation_items(status, created_at);

CREATE TABLE IF NOT EXISTS workspace_secrets (
  id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider text NOT NULL, ciphertext text NOT NULL, last4 text NOT NULL DEFAULT '',
  created_by text, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, provider));

CREATE OR REPLACE FUNCTION kvaos_append_only() RETURNS trigger AS $$
BEGIN
  IF current_setting('kvaos.purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW; -- the purge job may blank personal data (e.g. actor_email) in old audit rows
  END IF;
  RAISE EXCEPTION '% is append-only (% refused)', TG_TABLE_NAME, TG_OP;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS credits_ledger_append_only ON credits_ledger;
CREATE TRIGGER credits_ledger_append_only BEFORE UPDATE OR DELETE ON credits_ledger FOR EACH ROW EXECUTE FUNCTION kvaos_append_only();
DROP TRIGGER IF EXISTS audit_log_append_only ON audit_log;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION kvaos_append_only();

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kvaos_app') THEN CREATE ROLE kvaos_app NOLOGIN; END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO kvaos_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO kvaos_app;

CREATE OR REPLACE FUNCTION kvaos_ws_ids() RETURNS text[] AS $$
  SELECT coalesce(string_to_array(nullif(current_setting('kvaos.workspace_ids', true), ''), ','), ARRAY[]::text[])
$$ LANGUAGE sql STABLE;
CREATE OR REPLACE FUNCTION kvaos_project_ids() RETURNS text[] AS $$
  SELECT coalesce(string_to_array(nullif(current_setting('kvaos.project_ids', true), ''), ','), ARRAY[]::text[])
$$ LANGUAGE sql STABLE;

ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS projects_member ON projects;
CREATE POLICY projects_member ON projects TO kvaos_app
  USING (workspace_id = ANY (kvaos_ws_ids()) OR id = ANY (kvaos_project_ids()));
ALTER TABLE assets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS assets_member ON assets;
CREATE POLICY assets_member ON assets TO kvaos_app
  USING (project_id IN (SELECT id FROM projects));
ALTER TABLE renders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS renders_member ON renders;
CREATE POLICY renders_member ON renders TO kvaos_app
  USING (project_id IN (SELECT id FROM projects));
ALTER TABLE comments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS comments_member ON comments;
CREATE POLICY comments_member ON comments TO kvaos_app
  USING (project_id IN (SELECT id FROM projects));
ALTER TABLE credits_ledger ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ledger_member ON credits_ledger;
CREATE POLICY ledger_member ON credits_ledger TO kvaos_app
  USING (workspace_id = ANY (kvaos_ws_ids()));
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS invoices_member ON invoices;
CREATE POLICY invoices_member ON invoices TO kvaos_app
  USING (workspace_id = ANY (kvaos_ws_ids()));
ALTER TABLE workspace_secrets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS secrets_member ON workspace_secrets;
CREATE POLICY secrets_member ON workspace_secrets TO kvaos_app
  USING (workspace_id = ANY (kvaos_ws_ids()));
`,
  down: `
DROP POLICY IF EXISTS projects_member ON projects; ALTER TABLE projects DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS assets_member ON assets; ALTER TABLE assets DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS renders_member ON renders; ALTER TABLE renders DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS comments_member ON comments; ALTER TABLE comments DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ledger_member ON credits_ledger; ALTER TABLE credits_ledger DISABLE ROW LEVEL SECURITY;
DROP TRIGGER IF EXISTS credits_ledger_append_only ON credits_ledger;
DROP TABLE IF EXISTS workspace_secrets, moderation_items, audit_log, invoices, billing_events, project_members, invites;
DROP FUNCTION IF EXISTS kvaos_append_only(); DROP FUNCTION IF EXISTS kvaos_ws_ids(); DROP FUNCTION IF EXISTS kvaos_project_ids();
ALTER TABLE review_decisions DROP COLUMN IF EXISTS project_id, DROP COLUMN IF EXISTS user_id;
ALTER TABLE sessions DROP COLUMN IF EXISTS mfa_at, DROP COLUMN IF EXISTS workspace_id;
ALTER TABLE users DROP COLUMN IF EXISTS is_admin, DROP COLUMN IF EXISTS totp_secret, DROP COLUMN IF EXISTS totp_enabled_at,
  DROP COLUMN IF EXISTS totp_last_step, DROP COLUMN IF EXISTS suspended_at, DROP COLUMN IF EXISTS onboarded_at,
  DROP COLUMN IF EXISTS use_case, DROP COLUMN IF EXISTS delete_requested_at;
DROP INDEX IF EXISTS workspaces_customer_idx;
ALTER TABLE workspaces DROP COLUMN IF EXISTS plan, DROP COLUMN IF EXISTS billing_provider, DROP COLUMN IF EXISTS customer_id,
  DROP COLUMN IF EXISTS subscription_id, DROP COLUMN IF EXISTS subscription_status, DROP COLUMN IF EXISTS current_period_end,
  DROP COLUMN IF EXISTS suspended_at, DROP COLUMN IF EXISTS suspended_reason;
`,
};
