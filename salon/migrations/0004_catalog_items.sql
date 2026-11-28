-- Invoice types (services / products), a catalogue with per-item commission, per-barber commission overrides,
-- itemised invoice lines with frozen prices & commissions, product inventory, and payment method.
-- Existing invoices are untouched: they become invoice_type = 'service' with commission_mode = 'barber_rate'
-- (their frozen barber_share / shop_share keep driving dues and reports exactly as before).

ALTER TABLE invoices ADD COLUMN invoice_type TEXT NOT NULL DEFAULT 'service';        -- 'service' | 'product'
ALTER TABLE invoices ADD COLUMN commission_mode TEXT NOT NULL DEFAULT 'barber_rate'; -- 'barber_rate' (old) | 'per_item'
ALTER TABLE invoices ADD COLUMN payment_method TEXT;                                  -- NULL on old invoices
ALTER TABLE invoices ADD COLUMN items_count INTEGER;                                  -- total quantity on itemised invoices
CREATE INDEX idx_inv_type_date ON invoices(invoice_type, work_date);

CREATE TABLE catalog_items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('service','product')),
  name TEXT NOT NULL,
  price REAL NOT NULL CHECK (price >= 0),
  commission_type TEXT NOT NULL CHECK (commission_type IN ('percent','fixed')),
  commission_value REAL NOT NULL CHECK (commission_value >= 0),     -- % of the line, or SAR per unit
  track_stock INTEGER NOT NULL DEFAULT 0,                            -- products only
  stock_qty INTEGER NOT NULL DEFAULT 0,
  low_stock_at INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_catalog_kind ON catalog_items(kind, active, sort);

-- Optional per-barber commission for a specific service/product (overrides the item default).
CREATE TABLE catalog_commission_overrides (
  item_id TEXT NOT NULL REFERENCES catalog_items(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  commission_type TEXT NOT NULL CHECK (commission_type IN ('percent','fixed')),
  commission_value REAL NOT NULL CHECK (commission_value >= 0),
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (item_id, user_id)
);

-- Invoice lines: everything is frozen at the time of the invoice.
CREATE TABLE invoice_items (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  item_id TEXT REFERENCES catalog_items(id),
  kind TEXT NOT NULL CHECK (kind IN ('service','product')),
  name TEXT NOT NULL,
  unit_price REAL NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  line_total REAL NOT NULL,
  commission_type TEXT NOT NULL,
  commission_value REAL NOT NULL,
  commission_amount REAL NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_invitems_inv ON invoice_items(invoice_id);
CREATE INDEX idx_invitems_item ON invoice_items(item_id);

-- Inventory movements (sales, returns on rejection, manual adjustments).
CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES catalog_items(id),
  change INTEGER NOT NULL,
  balance_after INTEGER,
  reason TEXT NOT NULL,                      -- 'sale' | 'sale_edit' | 'return' | 'adjust'
  invoice_id TEXT REFERENCES invoices(id),
  note TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_stockmov_item ON stock_movements(item_id, created_at);
