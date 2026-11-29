-- Invoice photo reading (OCR / AI) + duplicate detection + audit timestamps.
-- Nothing existing changes: new columns are NULL on old rows.

-- 64-bit perceptual hash (dHash, hex) of uploaded images: finds re-uploads of the same photo.
ALTER TABLE files ADD COLUMN phash TEXT;
CREATE INDEX idx_files_sha ON files(sha256);

-- One row per analysed photo. The raw model output is kept unchanged for review/audit.
CREATE TABLE invoice_scans (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL REFERENCES files(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL,                     -- 'anthropic' | 'fake' (tests) | 'none'
  model TEXT,
  status TEXT NOT NULL CHECK (status IN ('ok','unreadable','failed','unavailable')),
  error TEXT,
  is_receipt INTEGER,
  total REAL,
  total_confidence TEXT,                      -- 'high' | 'medium' | 'low'
  currency TEXT,
  receipt_date TEXT,
  receipt_time TEXT,
  receipt_number TEXT,
  merchant TEXT,
  items_json TEXT,                            -- [{name, quantity, amount}]
  amounts_json TEXT,                          -- every amount seen on the receipt
  raw_json TEXT,                              -- original extraction, unchanged
  duration_ms INTEGER,
  invoice_id TEXT REFERENCES invoices(id),    -- set when an invoice is confirmed with this scan
  created_at TEXT NOT NULL
);
CREATE INDEX idx_scans_user ON invoice_scans(user_id, created_at);
CREATE INDEX idx_scans_number ON invoice_scans(receipt_number);
CREATE INDEX idx_scans_file ON invoice_scans(file_id);

ALTER TABLE invoices ADD COLUMN ocr_scan_id TEXT;
ALTER TABLE invoices ADD COLUMN amount_source TEXT;        -- 'manual' | 'ocr' | 'ocr_edited' (NULL on old rows)
ALTER TABLE invoices ADD COLUMN duplicate_flags TEXT;      -- JSON reasons shown to reviewers, acknowledged by the barber
ALTER TABLE invoices ADD COLUMN approved_at TEXT;
