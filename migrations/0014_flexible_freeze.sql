-- v2.3: flexible freeze / unfreeze — manual unfreeze at any time, optional expected date,
-- optional automatic unfreeze, and a full timestamped history. Adds columns only; no data is removed.
ALTER TABLE freezes ADD COLUMN expected_end_date TEXT;            -- optional, informational unless auto_unfreeze = 1
ALTER TABLE freezes ADD COLUMN auto_unfreeze INTEGER NOT NULL DEFAULT 0;
ALTER TABLE freezes ADD COLUMN frozen_by TEXT;
ALTER TABLE freezes ADD COLUMN unfrozen_at TEXT;                  -- exact time the unfreeze was recorded
ALTER TABLE freezes ADD COLUMN unfrozen_by TEXT;
ALTER TABLE freezes ADD COLUMN unfreeze_mode TEXT;                -- manual | auto
ALTER TABLE freezes ADD COLUMN extended INTEGER;                  -- 1 when the subscription was extended by the frozen days
ALTER TABLE freezes ADD COLUMN recorded_date TEXT;                -- local (Saudi) day the freeze was recorded
UPDATE freezes SET recorded_date = date(created_at, '+3 hours') WHERE recorded_date IS NULL;

-- Keep the old "expected days" as an expected date (informational only, never automatic).
UPDATE freezes SET expected_end_date = date(start_date, '+' || expected_days || ' days')
  WHERE expected_days IS NOT NULL AND expected_days > 0 AND expected_end_date IS NULL;
-- An open freeze whose start date was typed in the future was effectively in force from the day it was
-- recorded; that typed date is what the user expected the freeze to end — keep it as the expected date.
UPDATE freezes SET expected_end_date = start_date
  WHERE end_date IS NULL AND expected_end_date IS NULL AND start_date > recorded_date;
CREATE INDEX IF NOT EXISTS idx_freezes_open ON freezes(client_id, end_date);
