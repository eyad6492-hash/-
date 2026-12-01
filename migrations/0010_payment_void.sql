-- v1.9 — additive only. A payment recorded by mistake can be cancelled (voided) without deleting it:
-- it stays in the log, but no longer counts towards dues, totals or reports.
ALTER TABLE payments ADD COLUMN voided_at TEXT;
ALTER TABLE payments ADD COLUMN void_reason TEXT;
