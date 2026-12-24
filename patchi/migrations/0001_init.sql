-- Patchi Hair CRM : initial schema (Cloudflare D1 / SQLite)
-- Money is SAR rounded to 2 decimals by the server. Timestamps are ISO-8601 UTC; *_on / *_date columns are Riyadh dates.

-- ============ Users, roles & permissions ============
CREATE TABLE roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  is_full INTEGER NOT NULL DEFAULT 0,               -- 1 = every permission, now and in the future
  is_system INTEGER NOT NULL DEFAULT 0,             -- the admin role cannot be edited or deleted
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- Permission keys are defined once in public/js/shared.js (PERMISSIONS)
CREATE TABLE role_permissions (
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  PRIMARY KEY (role_id, permission)
);
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  email TEXT UNIQUE,
  full_name TEXT NOT NULL,
  phone TEXT,
  photo_file_id TEXT,
  password_hash TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES roles(id),
  full_access INTEGER NOT NULL DEFAULT 0,           -- personal full access regardless of role
  active INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,                                  -- removed employees keep their history
  must_change_password INTEGER NOT NULL DEFAULT 0,
  joined_on TEXT,
  notes TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- Per-employee exceptions on top of the role: allowed = 1 grants, 0 revokes
CREATE TABLE user_permissions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  allowed INTEGER NOT NULL,
  PRIMARY KEY (user_id, permission)
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE TABLE login_attempts (key TEXT PRIMARY KEY, failures INTEGER NOT NULL DEFAULT 0, locked_until TEXT, updated_at TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT, updated_by TEXT);
CREATE TABLE counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);

-- ============ Files (private: R2, or D1 chunks when R2 is not bound) ============
CREATE TABLE files (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                               -- avatar | product | photo | document
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  storage TEXT NOT NULL DEFAULT 'd1',
  storage_key TEXT,
  sha256 TEXT,
  attached INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_files_orphans ON files(attached, created_at);
CREATE TABLE file_chunks (file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE, idx INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (file_id, idx));

-- ============ Salons ============
CREATE TABLE salons (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,                           -- normalised name, for search and duplicate detection
  contact_name TEXT,
  phone TEXT,
  phone_key TEXT,                                   -- normalised phone (9665XXXXXXXX)
  city TEXT,
  district TEXT,
  address TEXT,
  maps_url TEXT,
  lat REAL,
  lng REAL,
  registered_on TEXT NOT NULL,
  assigned_to TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','prospect')),
  notes TEXT,
  external_id TEXT UNIQUE,                          -- customer id in the accounting system
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX idx_salons_assigned ON salons(assigned_to);
CREATE INDEX idx_salons_phone ON salons(phone_key);
CREATE INDEX idx_salons_name ON salons(name_key);
CREATE TABLE salon_contacts (
  id TEXT PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id),
  name TEXT NOT NULL,
  phone TEXT,
  position TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_contacts_salon ON salon_contacts(salon_id);
-- Communication and follow-up log
CREATE TABLE salon_followups (
  id TEXT PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  channel TEXT NOT NULL,                            -- call | whatsapp | note | other
  body TEXT NOT NULL,
  next_on TEXT,                                     -- follow-up reminder date
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_followups_salon ON salon_followups(salon_id, created_at);
CREATE INDEX idx_followups_next ON salon_followups(done, next_on);

-- ============ Products ============
CREATE TABLE products (
  id TEXT PRIMARY KEY,
  sku TEXT UNIQUE,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  description TEXT,
  details TEXT,
  price REAL NOT NULL DEFAULT 0,
  image_file_id TEXT REFERENCES files(id),
  active INTEGER NOT NULL DEFAULT 1,
  external_id TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- ============ Routes ============
CREATE TABLE route_plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  plan_date TEXT NOT NULL,
  user_id TEXT REFERENCES users(id),
  start_label TEXT,
  start_lat REAL,
  start_lng REAL,
  round_trip INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  distance_m INTEGER,
  duration_s INTEGER,
  geometry TEXT,                                    -- JSON [[lat,lng],…] on roads, only when a routing service produced it
  metric TEXT NOT NULL DEFAULT 'straight',          -- straight | google | ors : where the distances came from
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX idx_plans_date ON route_plans(plan_date, user_id);
CREATE TABLE route_stops (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES route_plans(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  salon_id TEXT REFERENCES salons(id),
  name TEXT NOT NULL,
  lat REAL,
  lng REAL,
  maps_url TEXT,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','done','missed','postponed','unreachable')),
  note TEXT,
  leg_m INTEGER,
  leg_s INTEGER,
  visit_id TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_stops_plan ON route_stops(plan_id, seq);
CREATE INDEX idx_stops_salon ON route_stops(salon_id);

-- ============ Visits ============
CREATE TABLE visits (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  salon_id TEXT NOT NULL REFERENCES salons(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  visit_on TEXT NOT NULL,
  visit_time TEXT,
  type TEXT NOT NULL,                               -- sale | collection | delivery | followup | demo | intro | other
  status TEXT NOT NULL CHECK (status IN ('planned','done','missed','postponed','unreachable')),
  notes TEXT,
  lat REAL,                                         -- where it was recorded, when the employee allowed location
  lng REAL,
  client_key TEXT UNIQUE,                           -- idempotency for double taps / retries
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_visits_salon ON visits(salon_id, visit_on);
CREATE INDEX idx_visits_user ON visits(user_id, visit_on);
CREATE INDEX idx_visits_on ON visits(visit_on, status);
CREATE TABLE visit_items (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL REFERENCES visits(id),
  product_id TEXT REFERENCES products(id),
  name TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0)
);
CREATE INDEX idx_visit_items ON visit_items(visit_id);
CREATE TABLE visit_notes (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL REFERENCES visits(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_visit_notes ON visit_notes(visit_id);

-- ============ Sales & invoices ============
-- One ledger: a sale IS its invoice, so sales totals and invoice totals can never disagree.
-- stage 'order' = requested, not yet sold (excluded from sales and debts); 'void' = cancelled, kept for the record.
CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  stage TEXT NOT NULL DEFAULT 'invoice' CHECK (stage IN ('order','invoice','void')),
  salon_id TEXT NOT NULL REFERENCES salons(id),
  user_id TEXT REFERENCES users(id),
  visit_id TEXT REFERENCES visits(id),
  issued_on TEXT NOT NULL,
  due_on TEXT,
  subtotal REAL NOT NULL,
  discount REAL NOT NULL DEFAULT 0,
  tax REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL CHECK (total >= 0),
  paid REAL NOT NULL DEFAULT 0,                     -- maintained from payment_allocations
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app','import','accounting')),
  external_id TEXT UNIQUE,                          -- original id in the accounting system
  external_number TEXT,                             -- original invoice number
  external_status TEXT,
  client_key TEXT UNIQUE,
  void_reason TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_inv_salon ON invoices(salon_id, issued_on);
CREATE INDEX idx_inv_user ON invoices(user_id, issued_on);
CREATE INDEX idx_inv_date ON invoices(stage, issued_on);
CREATE INDEX idx_inv_visit ON invoices(visit_id);
CREATE UNIQUE INDEX idx_inv_extnum ON invoices(external_number) WHERE external_number IS NOT NULL AND stage != 'void';
CREATE TABLE invoice_items (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  product_id TEXT REFERENCES products(id),
  name TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit_price REAL NOT NULL,
  line_total REAL NOT NULL
);
CREATE INDEX idx_items_invoice ON invoice_items(invoice_id);
CREATE INDEX idx_items_product ON invoice_items(product_id);

-- ============ Payments (collections) ============
CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  salon_id TEXT NOT NULL REFERENCES salons(id),
  user_id TEXT REFERENCES users(id),
  invoice_id TEXT REFERENCES invoices(id),          -- chosen invoice; NULL = oldest open invoices first
  visit_id TEXT REFERENCES visits(id),
  paid_on TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL,
  reference TEXT,
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app','import','accounting')),
  external_id TEXT UNIQUE,
  client_key TEXT UNIQUE,
  voided INTEGER NOT NULL DEFAULT 0,
  void_reason TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_pay_salon ON payments(salon_id, paid_on);
CREATE INDEX idx_pay_user ON payments(user_id, paid_on);
CREATE INDEX idx_pay_date ON payments(voided, paid_on);
CREATE INDEX idx_pay_visit ON payments(visit_id);
-- How each payment is spread over invoices (rebuilt per salon by worker/lib/ledger.js)
CREATE TABLE payment_allocations (
  payment_id TEXT NOT NULL REFERENCES payments(id),
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  amount REAL NOT NULL CHECK (amount > 0),
  PRIMARY KEY (payment_id, invoice_id)
);
CREATE INDEX idx_alloc_invoice ON payment_allocations(invoice_id);

-- ============ Attachments (visit photos, sale documents, payment proofs, salon photos) ============
CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL UNIQUE REFERENCES files(id),
  entity TEXT NOT NULL CHECK (entity IN ('visit','invoice','payment','salon')),
  entity_id TEXT NOT NULL,
  salon_id TEXT NOT NULL REFERENCES salons(id),
  label TEXT NOT NULL,                              -- visit | delivery | shelf | document | proof | salon
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_att_entity ON attachments(entity, entity_id);
CREATE INDEX idx_att_salon ON attachments(salon_id, created_at);

-- ============ Targets ============
CREATE TABLE targets (
  id TEXT PRIMARY KEY,
  period TEXT NOT NULL,                             -- YYYY-MM or YYYY
  metric TEXT NOT NULL CHECK (metric IN ('sales','collections','visits','new_salons','units')),
  user_id TEXT NOT NULL DEFAULT '',                 -- '' = whole company
  product_id TEXT NOT NULL DEFAULT '',              -- only for product targets
  value REAL NOT NULL CHECK (value > 0),
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL,
  UNIQUE (period, metric, user_id, product_id)
);

-- ============ Notifications & audit ============
CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_notif_user ON notifications(user_id, read_at, created_at);
CREATE TABLE notification_keys (key TEXT PRIMARY KEY, created_at TEXT NOT NULL);
CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  user_name TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  label TEXT,                                       -- human readable subject, e.g. the salon name
  before_json TEXT,
  after_json TEXT,
  reason TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_date ON audit_logs(created_at);
CREATE INDEX idx_audit_entity ON audit_logs(entity, entity_id);

-- ============ Import & accounting ============
CREATE TABLE import_batches (
  id TEXT PRIMARY KEY,
  entity TEXT NOT NULL,
  filename TEXT,
  created_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
-- Which record came from which import / accounting object; makes repeated imports and syncs idempotent
CREATE TABLE imported_records (
  source TEXT NOT NULL,                             -- 'file' or the accounting provider
  entity TEXT NOT NULL,
  external_key TEXT NOT NULL,
  record_id TEXT NOT NULL,
  batch_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (source, entity, external_key)
);
CREATE TABLE accounting_integrations (
  id TEXT PRIMARY KEY,                              -- 'main'
  provider TEXT NOT NULL,
  name TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',           -- addresses and field mapping only, never secrets
  entities_json TEXT NOT NULL DEFAULT '[]',
  auto_minutes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'untested',          -- untested | connected | error
  last_error TEXT,
  last_sync_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE sync_logs (
  id TEXT PRIMARY KEY,
  trigger TEXT NOT NULL,                            -- manual | auto
  status TEXT NOT NULL,                             -- running | ok | partial | error
  counts_json TEXT NOT NULL DEFAULT '{}',
  errors_json TEXT NOT NULL DEFAULT '[]',
  started_by TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX idx_sync_started ON sync_logs(started_at);

INSERT INTO counters (name, value) VALUES ('salon', 0), ('invoice', 1000), ('payment', 0), ('visit', 0);

-- ============ Suggested roles (all editable except the admin) ============
INSERT INTO roles (id, name, description, is_full, is_system, created_at, updated_at) VALUES
 ('role_admin', 'مدير النظام', 'صلاحية كاملة على كل الأقسام', 1, 1, '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z'),
 ('role_manager', 'مدير فريق', 'متابعة الفريق والصوالين والتقارير', 0, 0, '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z'),
 ('role_sales', 'موظف مبيعات', 'البيع والزيارات لصوالينه', 0, 0, '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z'),
 ('role_collector', 'موظف تحصيل', 'التحصيل ومتابعة المديونيات', 0, 0, '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z'),
 ('role_field', 'موظف ميداني', 'الزيارات والمسارات وصور التسليم', 0, 0, '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z');
INSERT INTO role_permissions (role_id, permission)
 SELECT 'role_manager', value FROM json_each('["dashboard.view","salons.view_all","salons.view_own","salons.create","salons.edit","sales.view","sales.create","sales.edit","invoices.view","payments.create","payments.view","payments.edit","debts.view","visits.view","visits.create","visits.edit","photos.upload","photos.view_others","reports.view","reports.export","employees.view","targets.manage","routes.view","routes.manage","products.manage"]')
 UNION ALL SELECT 'role_sales', value FROM json_each('["salons.view_own","salons.create","salons.edit","sales.view","sales.create","invoices.view","payments.create","payments.view","debts.view","visits.view","visits.create","photos.upload","routes.view"]')
 UNION ALL SELECT 'role_collector', value FROM json_each('["salons.view_own","invoices.view","payments.create","payments.view","debts.view","visits.view","visits.create","photos.upload","routes.view"]')
 UNION ALL SELECT 'role_field', value FROM json_each('["salons.view_own","visits.view","visits.create","photos.upload","routes.view"]');
