-- أغراضنا: an item can be "needed" or "running low" (أوشك على النفاد). Existing items stay as they are (NULL = needed).
ALTER TABLE needs ADD COLUMN stock TEXT;
CREATE INDEX IF NOT EXISTS ix_needs_owner ON needs (created_by, bought);
