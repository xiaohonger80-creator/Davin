/**
 * Migration 8 (hardening and scale).
 * - Account lockout: failed sign-ins are counted per account (not only per IP), so a password-guessing attack spread
 *   over many IPs still stops after 10 tries in 15 minutes.
 * - Indexes for the lookups that run on every request or every few seconds once there are thousands of users
 *   (session → user, user → workspaces, render queue and job reconciliation by status, plans by project, audit by
 *   workspace/actor, expired-session cleanup).
 */
export const MIGRATION_8 = {
  id: 8,
  sql: `
ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_logins integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS first_failed_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at timestamptz;
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS workspace_members_user_idx ON workspace_members(user_id);
CREATE INDEX IF NOT EXISTS renders_status_idx ON renders(status, created_at);
CREATE INDEX IF NOT EXISTS gen_jobs_status_idx ON gen_jobs(status, created_at);
CREATE INDEX IF NOT EXISTS gen_jobs_ws_idx ON gen_jobs(workspace_id, created_at);
CREATE INDEX IF NOT EXISTS plans_project_idx ON plans(project_id, created_at);
CREATE INDEX IF NOT EXISTS audit_log_ws_idx ON audit_log(workspace_id, created_at);
CREATE INDEX IF NOT EXISTS audit_log_actor_idx ON audit_log(actor_id, created_at);
`,
  down: `
DROP INDEX IF EXISTS sessions_user_idx;
DROP INDEX IF EXISTS sessions_expires_idx;
DROP INDEX IF EXISTS workspace_members_user_idx;
DROP INDEX IF EXISTS renders_status_idx;
DROP INDEX IF EXISTS gen_jobs_status_idx;
DROP INDEX IF EXISTS gen_jobs_ws_idx;
DROP INDEX IF EXISTS plans_project_idx;
DROP INDEX IF EXISTS audit_log_ws_idx;
DROP INDEX IF EXISTS audit_log_actor_idx;
ALTER TABLE users DROP COLUMN IF EXISTS failed_logins;
ALTER TABLE users DROP COLUMN IF EXISTS first_failed_at;
ALTER TABLE users DROP COLUMN IF EXISTS locked_until;
ALTER TABLE users DROP COLUMN IF EXISTS password_changed_at;
`,
};