-- v2.2: persistent daily review rounds + Haraj ad update log. New tables only; nothing existing changes.
-- A round lasts until the user presses «إنهاء مهمة المراجعة اليومية» — a new calendar day alone never resets it.
CREATE TABLE review_rounds (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'active',     -- active | completed
  start_date TEXT NOT NULL,                  -- Saudi date the round started
  started_at TEXT NOT NULL,
  started_by TEXT,
  last_client_id TEXT,                       -- where the user stopped (the client on screen)
  last_activity_at TEXT,
  completed_at TEXT,
  completed_date TEXT,                       -- Saudi date of completion
  completed_by TEXT,
  total_at_finish INTEGER,
  reviewed_at_finish INTEGER
);
CREATE UNIQUE INDEX idx_review_one_active ON review_rounds(status) WHERE status = 'active';
CREATE INDEX idx_review_rounds_started ON review_rounds(started_at);
CREATE TABLE review_round_items (
  round_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',    -- pending | reviewed
  reviewed_at TEXT,
  followup_id TEXT,
  PRIMARY KEY (round_id, client_id)
);
CREATE INDEX idx_review_items_client ON review_round_items(client_id);

CREATE TABLE haraj_updates (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,                      -- updated | not_updated
  note TEXT,
  user_id TEXT,
  user_name TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_haraj_created ON haraj_updates(created_at);
