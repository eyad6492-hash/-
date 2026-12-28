CREATE TABLE players (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL,
  total INTEGER NOT NULL DEFAULT 0, best INTEGER NOT NULL DEFAULT 0, best_boxes INTEGER NOT NULL DEFAULT 0,
  rounds INTEGER NOT NULL DEFAULT 0, level INTEGER NOT NULL DEFAULT 0, badges TEXT NOT NULL DEFAULT '[]',
  code_hash TEXT UNIQUE, hidden INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id), created_at INTEGER NOT NULL);
CREATE TABLE rounds (
  id TEXT PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id), season INTEGER NOT NULL,
  started_at INTEGER NOT NULL, finished_at INTEGER, status TEXT NOT NULL DEFAULT 'open', -- open, done, review, rejected
  config TEXT NOT NULL, drops TEXT, boxes INTEGER, best_combo INTEGER, score INTEGER, bonus INTEGER, reason TEXT
);
CREATE INDEX rounds_board ON rounds(status, season, finished_at);
CREATE INDEX rounds_player ON rounds(player_id, status, started_at);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO settings VALUES ('config', '{}'), ('season', '{"id":1,"name":"الموسم الأول"}');
-- Ready for later: weekly challenges, campaigns and seasons, set from the admin page.
CREATE TABLE campaigns (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, rules TEXT NOT NULL DEFAULT '{}'
);
