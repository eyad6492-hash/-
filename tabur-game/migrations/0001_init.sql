-- Tabur Game. Times are milliseconds since 1970. Days are counted in Riyadh time.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,                       -- full name, for management only
  nick TEXT,                                -- public name, chosen by the player
  phone TEXT UNIQUE,                        -- +9665XXXXXXXX, never sent to public pages
  phone_verified INTEGER NOT NULL DEFAULT 0,
  city TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','banned','deleted')),
  hidden INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),   -- kept equal to SUM(scores.points)
  best INTEGER NOT NULL DEFAULT 0, best_boxes INTEGER NOT NULL DEFAULT 0, boxes INTEGER NOT NULL DEFAULT 0,
  rounds INTEGER NOT NULL DEFAULT 0, level INTEGER NOT NULL DEFAULT 0, badges TEXT NOT NULL DEFAULT '[]',
  code_hash TEXT UNIQUE, invite TEXT NOT NULL UNIQUE, invited_by TEXT REFERENCES users(id),
  consent_version TEXT, consent_at INTEGER, registered_at INTEGER,
  created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL
);
CREATE INDEX users_registered ON users(registered_at);
CREATE INDEX users_total ON users(status, total);
CREATE INDEX users_city ON users(city);

CREATE TABLE user_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX user_sessions_user ON user_sessions(user_id);

CREATE TABLE roles (id TEXT PRIMARY KEY, name TEXT NOT NULL, permissions TEXT NOT NULL);
INSERT INTO roles VALUES
 ('super_admin','المسؤول الرئيسي','["*"]'),
 ('admin','مشرف إداري','["players.view","players.details","board.view","players.manage","players.ban","reports.view","competitions.manage"]'),
 ('moderator','مشرف متابعة','["players.view","board.view"]');

CREATE TABLE admins (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES roles(id), password TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','deleted')),
  created_by TEXT REFERENCES admins(id), created_at INTEGER NOT NULL, seen_at INTEGER
);
CREATE TABLE admin_permissions (admin_id TEXT NOT NULL REFERENCES admins(id), permission TEXT NOT NULL, PRIMARY KEY (admin_id, permission));
CREATE TABLE admin_sessions (token_hash TEXT PRIMARY KEY, admin_id TEXT NOT NULL REFERENCES admins(id), created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX admin_sessions_admin ON admin_sessions(admin_id);

CREATE TABLE game_sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), season INTEGER NOT NULL,
  started_at INTEGER NOT NULL, finished_at INTEGER,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','review','rejected')),
  config TEXT NOT NULL, drops TEXT, boxes INTEGER, best_combo INTEGER, score INTEGER, bonus INTEGER, reason TEXT
);
CREATE INDEX game_sessions_user ON game_sessions(user_id, started_at);
CREATE INDEX game_sessions_done ON game_sessions(status, finished_at);

-- Every point has a row here: from a checked round, a level bonus, or a signed correction.
CREATE TABLE scores (
  id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), session_id TEXT REFERENCES game_sessions(id),
  kind TEXT NOT NULL CHECK (kind IN ('round','bonus','adjust')), points INTEGER NOT NULL, season INTEGER NOT NULL,
  admin_id TEXT REFERENCES admins(id), reason TEXT, created_at INTEGER NOT NULL,
  UNIQUE (session_id, kind),
  CHECK (kind <> 'adjust' OR (admin_id IS NOT NULL AND length(reason) >= 2))
);
CREATE INDEX scores_time ON scores(created_at, user_id);
CREATE INDEX scores_user ON scores(user_id, created_at);

-- The general ranking, always worked out from the trusted scores.
CREATE VIEW leaderboard AS
  SELECT s.user_id, s.season, SUM(s.points) AS total, MAX(CASE WHEN s.kind = 'round' THEN s.points ELSE 0 END) AS best
  FROM scores s JOIN users u ON u.id = s.user_id WHERE u.status = 'active' AND u.hidden = 0 GROUP BY s.user_id, s.season;

CREATE TABLE admin_activity_logs (
  id INTEGER PRIMARY KEY, admin_id TEXT REFERENCES admins(id), action TEXT NOT NULL, target_type TEXT, target_id TEXT,
  reason TEXT, details TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL
);
CREATE INDEX admin_activity_admin ON admin_activity_logs(admin_id, created_at);
CREATE TRIGGER admin_logs_no_update BEFORE UPDATE ON admin_activity_logs BEGIN SELECT RAISE(ABORT, 'logs are permanent'); END;
CREATE TRIGGER admin_logs_no_delete BEFORE DELETE ON admin_activity_logs BEGIN SELECT RAISE(ABORT, 'logs are permanent'); END;
CREATE TRIGGER scores_no_update BEFORE UPDATE ON scores BEGIN SELECT RAISE(ABORT, 'scores are permanent'); END;
CREATE TRIGGER scores_no_delete BEFORE DELETE ON scores BEGIN SELECT RAISE(ABORT, 'scores are permanent'); END;

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO settings VALUES ('config','{}'), ('season','{"id":1,"name":"الموسم الأول"}'), ('platform','{}');

CREATE TABLE competitions (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, created_by TEXT REFERENCES admins(id), created_at INTEGER NOT NULL, CHECK (ends_at > starts_at)
);
CREATE TABLE otp_codes (
  phone TEXT NOT NULL, purpose TEXT NOT NULL, code_hash TEXT NOT NULL, payload TEXT NOT NULL DEFAULT '{}', tries INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL, PRIMARY KEY (phone, purpose)
);
CREATE TABLE security_events (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, source TEXT, subject TEXT, created_at INTEGER NOT NULL);
CREATE INDEX security_events_time ON security_events(created_at);
CREATE TABLE rate_limits (key TEXT PRIMARY KEY, n INTEGER NOT NULL, reset_at INTEGER NOT NULL);
CREATE TABLE blocked_phones (phone_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
