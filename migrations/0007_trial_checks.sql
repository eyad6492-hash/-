-- v1.6 — additive only. Daily follow-up checks for trial clients (one row per trial per day).
CREATE TABLE trial_checks (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  trial_id TEXT NOT NULL REFERENCES trials(id) ON DELETE CASCADE,
  user_id TEXT,
  user_name TEXT,
  checked_at TEXT NOT NULL,
  UNIQUE (date, trial_id)
);
CREATE INDEX idx_trial_checks_trial ON trial_checks(trial_id, date);
