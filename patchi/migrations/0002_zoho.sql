-- One-way link from Zoho Books (Zoho → Patchi Hair). Additive only: nothing that exists is changed or removed.

-- The customer, company or organisation as it is in Zoho. One customer may own several salons (branches).
CREATE TABLE customers (
  id TEXT PRIMARY KEY,                              -- Zoho customer id
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  company_name TEXT,
  type TEXT NOT NULL DEFAULT 'business',            -- business | individual
  contact_name TEXT,
  phone TEXT,
  phone_key TEXT,
  email TEXT,
  tax_no TEXT,
  city TEXT,
  district TEXT,
  address TEXT,
  category TEXT,
  status TEXT NOT NULL DEFAULT 'active',            -- active | inactive | deleted (in Zoho)
  notes TEXT,
  receivable REAL,                                  -- what Zoho says this customer owes
  branches_json TEXT NOT NULL DEFAULT '[]',         -- extra addresses found in Zoho
  hold INTEGER NOT NULL DEFAULT 0,                  -- 1 = unlinked by hand: never link again without a person
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_customers_name ON customers(name_key);

ALTER TABLE salons ADD COLUMN customer_id TEXT;     -- customers.id; several salons may share one customer
ALTER TABLE salons ADD COLUMN customer_main INTEGER NOT NULL DEFAULT 0;  -- receives invoices that name no branch
ALTER TABLE salons ADD COLUMN from_zoho INTEGER NOT NULL DEFAULT 0;      -- created by the link, not typed here
ALTER TABLE salons ADD COLUMN company_name TEXT;
ALTER TABLE salons ADD COLUMN email TEXT;
ALTER TABLE salons ADD COLUMN tax_no TEXT;
CREATE INDEX idx_salons_customer ON salons(customer_id);

ALTER TABLE products ADD COLUMN tax_name TEXT;
ALTER TABLE products ADD COLUMN tax_percent REAL;
ALTER TABLE products ADD COLUMN external_image TEXT;                     -- Zoho image already copied

ALTER TABLE invoices ADD COLUMN credits REAL NOT NULL DEFAULT 0;         -- settled in Zoho without a payment (credit note, write-off)
ALTER TABLE invoices ADD COLUMN currency TEXT;
ALTER TABLE invoices ADD COLUMN external_balance REAL;                   -- what Zoho says is left, to check our own figure against
ALTER TABLE invoices ADD COLUMN salon_fixed INTEGER NOT NULL DEFAULT 0;  -- branch chosen by hand

ALTER TABLE payments ADD COLUMN external_parent TEXT;                    -- Zoho payment id; one payment can cover several branches
ALTER TABLE payments ADD COLUMN external_split TEXT;                     -- JSON [[invoice id, amount]]: exactly how Zoho spread it
CREATE INDEX idx_pay_parent ON payments(external_parent);

-- Every record seen in Zoho, its last known version, and the record it became here.
CREATE TABLE zoho_records (
  entity TEXT NOT NULL,                             -- customers | products | invoices | payments
  zoho_id TEXT NOT NULL,
  local_id TEXT,
  customer_id TEXT,
  sig TEXT,                                         -- fingerprint of the newest version seen in a list
  data_json TEXT,                                   -- last version read
  status TEXT NOT NULL,                             -- queued (to read) | ready (to save) | done | waiting (for its customer) | review | failed | gone
  message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  seen TEXT,                                        -- last full round that listed it
  updated_at TEXT NOT NULL,
  PRIMARY KEY (entity, zoho_id)
);
CREATE INDEX idx_zoho_status ON zoho_records(status, entity);
CREATE INDEX idx_zoho_customer ON zoho_records(customer_id);
CREATE TABLE sync_events (
  id TEXT PRIMARY KEY,
  run_id TEXT,
  entity TEXT NOT NULL,
  zoho_id TEXT,
  local_id TEXT,
  action TEXT NOT NULL,                             -- created | updated | linked | voided | gone | review | waiting | failed | retried | image | connection
  status TEXT NOT NULL,                             -- ok | warn | error
  label TEXT,
  message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_sync_events ON sync_events(created_at);
ALTER TABLE accounting_integrations ADD COLUMN lock_until TEXT;
-- Encrypted OAuth tokens. Never returned by the API and never part of a backup.
CREATE TABLE integration_secrets (id TEXT PRIMARY KEY, value TEXT NOT NULL, meta_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL);
