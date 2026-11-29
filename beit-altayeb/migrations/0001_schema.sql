-- هيكل قاعدة بيانات بيت الطيب (مُصدَّر من D1 الإنتاج — الهيكل فقط بدون بيانات)

CREATE TABLE audit_log(id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, user_id TEXT, user_name TEXT, action TEXT, type TEXT, section TEXT, person_id TEXT, ok INTEGER DEFAULT 1, data TEXT);

CREATE TABLE branches(root_id TEXT PRIMARY KEY, name TEXT NOT NULL, sort INTEGER DEFAULT 0);

CREATE TABLE content(id TEXT PRIMARY KEY, coll TEXT NOT NULL, data TEXT, created_by TEXT, updated_by TEXT, updated_at TEXT, deleted INTEGER DEFAULT 0);

CREATE TABLE invites(token_hash TEXT PRIMARY KEY, email TEXT, role TEXT, branch_root TEXT, perms_add TEXT, perms_remove TEXT, person_id TEXT, created_by TEXT, created_at TEXT, used_by TEXT, used_at TEXT);

CREATE TABLE login_attempts(email TEXT PRIMARY KEY, fails INTEGER DEFAULT 0, locked_until TEXT);

CREATE TABLE mail_campaigns (
  id TEXT PRIMARY KEY, news_id TEXT NOT NULL, subject TEXT, target TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled', send_at TEXT, started_at TEXT, finished_at TEXT,
  created_by TEXT, created_at TEXT, total INTEGER DEFAULT 0, sent INTEGER DEFAULT 0, failed INTEGER DEFAULT 0
);

CREATE TABLE mail_group_members (group_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (group_id, user_id));

CREATE TABLE mail_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT);

CREATE TABLE mail_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id TEXT NOT NULL, user_id TEXT, email TEXT,
  status TEXT NOT NULL, provider_id TEXT, error TEXT, claim TEXT, at TEXT,
  UNIQUE (campaign_id, user_id)
);

CREATE TABLE mail_prefs (user_id TEXT PRIMARY KEY, opt_in INTEGER NOT NULL DEFAULT 0, unsub_token TEXT UNIQUE, updated_at TEXT);

CREATE TABLE marriages (
  a_id TEXT NOT NULL, b_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'current', note TEXT,
  created_at TEXT, created_by TEXT,
  PRIMARY KEY (a_id, b_id), CHECK (a_id < b_id)
);

CREATE TABLE media(key TEXT PRIMARY KEY, owner_id TEXT, kind TEXT, person_id TEXT, content_type TEXT, size INTEGER, created_at TEXT);

CREATE TABLE news_reads (user_id TEXT NOT NULL, news_id TEXT NOT NULL, at TEXT, PRIMARY KEY (user_id, news_id));

CREATE TABLE permissions(code TEXT PRIMARY KEY, name TEXT NOT NULL, owner_only INTEGER DEFAULT 0);

CREATE TABLE person_contacts(person_id TEXT PRIMARY KEY, phone TEXT, email TEXT, updated_at TEXT);

CREATE TABLE personal_tree_links (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL,
  from_node TEXT NOT NULL,
  to_node TEXT NOT NULL,
  kind TEXT NOT NULL,
  label TEXT,
  created_at TEXT,
  UNIQUE (tree_id, from_node, to_node, kind)
);

CREATE TABLE personal_tree_nodes (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL,
  person_ref TEXT,                   -- معرّف شخص رسمي (قراءة فقط) أو NULL للشخص المحلي
  name TEXT NOT NULL,
  gender TEXT,
  birth_date TEXT,
  description TEXT,
  photo_key TEXT,                    -- صورة خاصة بالشجرة (لا تظهر إلا لصاحبها أو عبر رابط مشاركة موقّع)
  extra TEXT,                        -- معلومات اختيارية وترتيب العرض (JSON)
  created_at TEXT, updated_at TEXT
);

CREATE TABLE personal_trees (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,            -- حساب صاحب الشجرة (users.id)
  name TEXT NOT NULL,
  root_node TEXT,                    -- الشخص الرئيسي (personal_tree_nodes.id)
  settings TEXT,                     -- إعدادات العرض (JSON)
  share_token TEXT UNIQUE,           -- NULL = غير مشاركة (الافتراضي)
  share_opts TEXT,                   -- {audience: members|link, nodes: [...]|null, mode: brief|detailed}
  created_at TEXT, updated_at TEXT
);

CREATE TABLE persons(id TEXT PRIMARY KEY, name TEXT NOT NULL, father_id TEXT, mother_id TEXT, gender TEXT DEFAULT 'm', review INTEGER DEFAULT 0, base INTEGER DEFAULT 0, deceased INTEGER DEFAULT 0, death_date TEXT, birth_date TEXT, minor INTEGER DEFAULT 0, hidden INTEGER DEFAULT 0, note TEXT, photo_key TEXT, privacy TEXT, spouses TEXT, updated_at TEXT, updated_by TEXT, external INTEGER NOT NULL DEFAULT 0);

CREATE TABLE policy_acceptances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  version TEXT NOT NULL,
  accepted INTEGER NOT NULL DEFAULT 1,
  accepted_at TEXT NOT NULL,
  context TEXT,          -- register / reaccept
  ip TEXT, user_agent TEXT
);

CREATE TABLE policy_versions (
  version TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  requires_reaccept INTEGER NOT NULL DEFAULT 0,  -- 1 = يُطلب من الحسابات الحالية الموافقة من جديد
  published_at TEXT NOT NULL,
  published_by TEXT
);

CREATE TABLE privacy_requests (
  id TEXT PRIMARY KEY,
  track_hash TEXT UNIQUE,          -- رمز المتابعة (مخزّن مشفّراً)
  user_id TEXT,                    -- إن قُدّم من حساب
  person_id TEXT,                  -- الشخص في الشجرة (إن حُدد)
  requester_name TEXT NOT NULL,
  requester_contact TEXT,          -- جوال أو بريد للتحقق والإشعار
  relation TEXT,                   -- self / guardian / other
  items TEXT NOT NULL,             -- المطلوب (JSON)
  details TEXT,
  status TEXT NOT NULL DEFAULT 'pending', -- pending / verifying / approved / rejected / done
  verification_note TEXT, decision_note TEXT, applied TEXT, -- ما نُفّذ فعلياً (JSON)
  ip TEXT, created_at TEXT, updated_at TEXT, decided_by TEXT, decided_at TEXT, executed_at TEXT
);

CREATE TABLE profiles(user_id TEXT PRIMARY KEY, data TEXT, photo_key TEXT, photo_status TEXT, photo_at TEXT, visibility TEXT, admin_visibility TEXT, gallery TEXT, gallery_hidden TEXT, updated_at TEXT);

CREATE TABLE relation_claims (
  id TEXT PRIMARY KEY,
  subject_id TEXT,            -- الشخص الذي وُثّقت له الصلة (مثلاً: صاحب الحساب)
  relation TEXT NOT NULL,     -- الصلة كما أدخلها: p_grandmother, amma, khal ...
  target_id TEXT,             -- القريب المختار من الموسوعة
  holder_id TEXT NOT NULL,    -- الرابط الذري المحفوظ: هذا الشخص...
  field TEXT NOT NULL,        -- ...حقله (father / mother / spouse)...
  value TEXT NOT NULL,        -- ...يساوي هذا الشخص
  prev_value TEXT,            -- القيمة السابقة إن وُجدت (للتعارض والتراجع)
  status TEXT NOT NULL,       -- applied / pending / rejected / exists / superseded
  source TEXT NOT NULL,       -- member / admin
  reason TEXT,
  note TEXT,
  request_id TEXT,
  created_by TEXT, created_at TEXT, decided_by TEXT, decided_at TEXT
);

CREATE TABLE requests(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT, note TEXT, target_person TEXT, status TEXT DEFAULT 'pending', decided_by TEXT, decided_at TEXT, decision_note TEXT, created_at TEXT);

CREATE TABLE resets(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT, used INTEGER DEFAULT 0);

CREATE TABLE role_permissions(role TEXT NOT NULL, perm TEXT NOT NULL, PRIMARY KEY(role,perm));

CREATE TABLE roles(code TEXT PRIMARY KEY, name TEXT NOT NULL, name_en TEXT, sort INTEGER DEFAULT 0);

CREATE TABLE rsvp(event_id TEXT NOT NULL, user_id TEXT NOT NULL, at TEXT, PRIMARY KEY(event_id,user_id));

CREATE TABLE sessions(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT, expires_at TEXT);

CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE supervisor_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  scopes TEXT NOT NULL,            -- النطاقات المطلوبة (JSON)
  perms TEXT NOT NULL,             -- الصلاحيات المطلوبة (JSON)
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending',  -- pending/review/info/approved/partial/rejected/cancelled
  granted_scopes TEXT, granted_perms TEXT, -- ما اعتمده المدير الأعلى فعلياً
  admin_note TEXT, member_reply TEXT,
  created_at TEXT, updated_at TEXT, decided_by TEXT, decided_at TEXT
);

CREATE TABLE user_roles(user_id TEXT PRIMARY KEY, role TEXT NOT NULL, branch_root TEXT, perms_add TEXT, perms_remove TEXT, active INTEGER DEFAULT 1, updated_at TEXT, updated_by TEXT, scopes TEXT);

CREATE TABLE users(id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, pass_hash TEXT, pass_salt TEXT, status TEXT DEFAULT 'pending', is_super INTEGER DEFAULT 0, person_id TEXT UNIQUE, created_at TEXT, last_login TEXT);

CREATE INDEX idx_audit_at ON audit_log(at);

CREATE INDEX idx_content_coll ON content(coll);

CREATE INDEX idx_persons_father ON persons(father_id);

CREATE INDEX mail_campaigns_status ON mail_campaigns(status, send_at);

CREATE INDEX mail_log_claim ON mail_log(claim);

CREATE INDEX mail_log_status ON mail_log(status);

CREATE INDEX marriages_b ON marriages(b_id);

CREATE INDEX personal_tree_links_tree ON personal_tree_links(tree_id);

CREATE INDEX personal_tree_nodes_tree ON personal_tree_nodes(tree_id);

CREATE INDEX personal_trees_owner ON personal_trees(owner_id);

CREATE INDEX policy_acceptances_user ON policy_acceptances(user_id, version);

CREATE INDEX privacy_requests_status ON privacy_requests(status, created_at);

CREATE INDEX relation_claims_edge ON relation_claims(holder_id, field, status);

CREATE INDEX relation_claims_status ON relation_claims(status, created_at);

CREATE INDEX supervisor_requests_status ON supervisor_requests(status, created_at);

CREATE INDEX supervisor_requests_user ON supervisor_requests(user_id, status);

CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT,'audit log is append-only'); END;

CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT,'audit log is append-only'); END;

CREATE TRIGGER policy_acceptances_no_delete BEFORE DELETE ON policy_acceptances BEGIN SELECT RAISE(ABORT, 'acceptances are append-only'); END;

CREATE TRIGGER policy_acceptances_no_update BEFORE UPDATE ON policy_acceptances BEGIN SELECT RAISE(ABORT, 'acceptances are append-only'); END;

CREATE TRIGGER policy_versions_no_delete BEFORE DELETE ON policy_versions BEGIN SELECT RAISE(ABORT, 'policy versions are immutable'); END;

CREATE TRIGGER policy_versions_no_update BEFORE UPDATE OF body, version, published_at ON policy_versions BEGIN SELECT RAISE(ABORT, 'policy versions are immutable'); END;

CREATE TRIGGER super_no_delete BEFORE DELETE ON users WHEN OLD.is_super=1 BEGIN SELECT RAISE(ABORT,'super admin is protected'); END;

CREATE TRIGGER super_no_demote BEFORE UPDATE OF is_super ON users WHEN OLD.is_super=1 AND NEW.is_super!=1 BEGIN SELECT RAISE(ABORT,'super admin is protected'); END;

CREATE TRIGGER super_no_disable BEFORE UPDATE OF status ON users WHEN OLD.is_super=1 AND NEW.status!='active' BEGIN SELECT RAISE(ABORT,'super admin is protected'); END;

CREATE TRIGGER super_no_role BEFORE INSERT ON user_roles WHEN (SELECT is_super FROM users WHERE id=NEW.user_id)=1 BEGIN SELECT RAISE(ABORT,'super admin is protected'); END;

CREATE TRIGGER super_single_ins BEFORE INSERT ON users WHEN NEW.is_super=1 AND (SELECT count(*) FROM users WHERE is_super=1)>0 BEGIN SELECT RAISE(ABORT,'only one super admin'); END;

CREATE TRIGGER super_single_upd BEFORE UPDATE OF is_super ON users WHEN NEW.is_super=1 AND OLD.is_super=0 AND (SELECT count(*) FROM users WHERE is_super=1)>0 BEGIN SELECT RAISE(ABORT,'only one super admin'); END;
