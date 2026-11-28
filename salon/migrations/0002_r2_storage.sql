-- Cloudflare R2 storage: each file row keeps the object key it is stored under in the bucket.
-- Old rows (storage = 'd1') keep working from file_chunks until moved with the storage migration tool.
ALTER TABLE files ADD COLUMN storage_key TEXT;
CREATE INDEX idx_files_unattached ON files(attached, created_at);
