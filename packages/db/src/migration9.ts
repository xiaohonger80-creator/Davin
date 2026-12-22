/**
 * Migration 9 (Davin learns from finished videos).
 * - lessons: one per project — how its latest rendered version was built (structure, pacing, captions, audio, a
 *   text-free skeleton), who built it (Davin, the user, or an outside AI agent over MCP such as Claude, ChatGPT or
 *   Gemini) and how well it did (render tier, QC, delivery, client approval). Davin recalls the best ones when planning.
 * - workspaces.share_lessons: opt-in. Only then may other workspaces' Davin see this workspace's lessons, and only
 *   their structure (never titles, texts, media or briefs).
 * - api_keys.last_client: the MCP client name an agent sent in `initialize` (e.g. "claude-ai", "openai-mcp").
 */
export const MIGRATION_9 = {
  id: 9,
  sql: `
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS share_lessons boolean NOT NULL DEFAULT false;
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS last_client text;
CREATE TABLE IF NOT EXISTS lessons (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id text NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  version integer NOT NULL,
  source text NOT NULL,
  client text,
  contributors jsonb NOT NULL DEFAULT '{}',
  aspect text NOT NULL,
  duration_sec real NOT NULL,
  topic text NOT NULL DEFAULT '',
  structure jsonb NOT NULL,
  skeleton jsonb NOT NULL,
  signals jsonb NOT NULL DEFAULT '{}',
  score real NOT NULL DEFAULT 0,
  embedding jsonb,
  shared boolean NOT NULL DEFAULT false,
  hidden boolean NOT NULL DEFAULT false,
  uses integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS lessons_ws_idx ON lessons(workspace_id, score DESC);
CREATE INDEX IF NOT EXISTS lessons_shared_idx ON lessons(shared, hidden, score DESC);
`,
  down: `
DROP TABLE IF EXISTS lessons;
ALTER TABLE api_keys DROP COLUMN IF EXISTS last_client;
ALTER TABLE workspaces DROP COLUMN IF EXISTS share_lessons;
`,
};
