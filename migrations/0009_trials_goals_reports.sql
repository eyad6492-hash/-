-- v1.8 — additive only. Richer client goals, trial daily reviews & decisions, report campaign name & images.
ALTER TABLE clients ADD COLUMN ad_goal_label TEXT;   -- name of a custom goal
ALTER TABLE clients ADD COLUMN ad_goal_desc TEXT;    -- free description of the goal
ALTER TABLE clients ADD COLUMN ad_kpi TEXT;          -- main KPI (metric key or custom text)
ALTER TABLE trials ADD COLUMN ad_goal TEXT;
ALTER TABLE trials ADD COLUMN ad_goal_label TEXT;
ALTER TABLE trials ADD COLUMN ad_kpi TEXT;
ALTER TABLE trials ADD COLUMN decision_note TEXT;    -- note on the decision taken when the trial ended
ALTER TABLE trial_checks ADD COLUMN metrics TEXT;    -- JSON [{key,label,unit,value}] entered in the day's review
ALTER TABLE trial_checks ADD COLUMN note TEXT;
ALTER TABLE reports ADD COLUMN campaign_name TEXT;
ALTER TABLE reports ADD COLUMN has_images INTEGER NOT NULL DEFAULT 0;
CREATE TABLE report_images (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  data TEXT NOT NULL,       -- base64, served only through the authenticated API
  caption TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_report_images_report ON report_images(report_id);
