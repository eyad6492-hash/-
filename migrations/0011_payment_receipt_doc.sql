-- v2.0: PDF payment receipts. Each payment gets its own permanent receipt number; nothing is deleted.
ALTER TABLE payments ADD COLUMN receipt_seq INTEGER;
ALTER TABLE payments ADD COLUMN receipt_no TEXT;
ALTER TABLE payments ADD COLUMN receipt_issued_at TEXT;   -- first time the PDF receipt was issued
ALTER TABLE payments ADD COLUMN cover_from TEXT;          -- first due period settled by this payment
ALTER TABLE payments ADD COLUMN cover_to TEXT;            -- end of the last period it fully settles
-- number existing payments in the order they were received
UPDATE payments SET receipt_seq = (
  SELECT COUNT(*) FROM payments p2
  WHERE p2.date < payments.date
     OR (p2.date = payments.date AND p2.created_at < payments.created_at)
     OR (p2.date = payments.date AND p2.created_at = payments.created_at AND p2.id <= payments.id)
);
UPDATE payments SET receipt_no = 'MB-' || printf('%05d', receipt_seq);
CREATE UNIQUE INDEX idx_payments_receipt_seq ON payments(receipt_seq);
