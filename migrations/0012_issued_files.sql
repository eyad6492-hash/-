-- v2.1: per-client archive of issued PDFs (reports, receipts, quotes…). Each issue is kept as its own copy.
CREATE TABLE issued_files (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  category TEXT NOT NULL,           -- performance | views | clicks | sales | conversions | receipt | subscription | quote | other
  title TEXT NOT NULL,
  filename TEXT NOT NULL,
  source_type TEXT,                 -- payment | report | quote
  source_id TEXT,
  fingerprint TEXT,                 -- same source + same content → not stored twice
  period_from TEXT,
  period_to TEXT,
  amount REAL,
  pay_date TEXT,
  next_due TEXT,
  ref_no TEXT,                      -- receipt / quote number
  size INTEGER NOT NULL,
  chunks INTEGER NOT NULL,
  share_hash TEXT,                  -- sha256 of the public share token (token itself is never stored)
  share_expires_at TEXT,
  created_by TEXT,
  created_by_name TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_issued_files_client ON issued_files(client_id, created_at);
CREATE INDEX idx_issued_files_source ON issued_files(source_type, source_id);
CREATE UNIQUE INDEX idx_issued_files_share ON issued_files(share_hash);
CREATE TABLE issued_file_chunks (
  file_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  data TEXT NOT NULL,               -- base64, ≤ 900 KB per row
  PRIMARY KEY (file_id, idx)
);
