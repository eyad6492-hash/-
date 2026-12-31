-- Read-only connector (MCP) for Claude. Additive only: no existing table is touched.
-- Tokens are stored as sha256 hashes; the tokens themselves are never saved.
CREATE TABLE connector_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE TABLE connector_tokens (
  hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES connector_grants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,             -- code | access | refresh
  expires_at TEXT NOT NULL,
  redirect_uri TEXT,              -- code only
  challenge TEXT                  -- code only (PKCE S256)
);
CREATE INDEX idx_connector_tokens_grant ON connector_tokens(grant_id);
