-- Phone and password sign-in, and password recovery. Adds only: no player, point or round is touched.
ALTER TABLE users ADD COLUMN password TEXT;                          -- Argon2id, never readable by anyone
ALTER TABLE users ADD COLUMN password_at INTEGER;
ALTER TABLE users ADD COLUMN last_login_at INTEGER;
ALTER TABLE users ADD COLUMN failed_logins INTEGER NOT NULL DEFAULT 0; -- since the last good sign-in
ALTER TABLE users ADD COLUMN notice_at INTEGER;                      -- a password change the player has not been shown yet

CREATE TABLE password_requests (
  id INTEGER PRIMARY KEY, ref TEXT NOT NULL UNIQUE, user_id TEXT REFERENCES users(id), phone TEXT,   -- user_id is empty when the number has no account
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','review','approved','solved','rejected')),
  admin_id TEXT REFERENCES admins(id), reason TEXT, verified_at INTEGER, verified_how TEXT CHECK (verified_how IN ('code','call')),
  check_hash TEXT, check_tries INTEGER NOT NULL DEFAULT 0, check_expires INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, closed_at INTEGER
);
CREATE UNIQUE INDEX password_requests_open_phone ON password_requests(phone) WHERE status IN ('new','review','approved');
CREATE UNIQUE INDEX password_requests_open_user ON password_requests(user_id) WHERE status IN ('new','review','approved');
CREATE INDEX password_requests_status ON password_requests(status, created_at);

CREATE TABLE password_request_events (
  id INTEGER PRIMARY KEY, request_id INTEGER NOT NULL REFERENCES password_requests(id), admin_id TEXT REFERENCES admins(id),  -- no admin: the player or the system
  action TEXT NOT NULL, note TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX password_request_events_request ON password_request_events(request_id, id);
CREATE TRIGGER password_request_events_no_update BEFORE UPDATE ON password_request_events BEGIN SELECT RAISE(ABORT, 'logs are permanent'); END;
CREATE TRIGGER password_request_events_no_delete BEFORE DELETE ON password_request_events BEGIN SELECT RAISE(ABORT, 'logs are permanent'); END;

-- One-time permissions to choose a new password. Only a hash of the link is kept.
CREATE TABLE password_resets (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), request_id INTEGER REFERENCES password_requests(id),
  via TEXT NOT NULL CHECK (via IN ('otp','code','admin')), admin_id TEXT REFERENCES admins(id),
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER, used_nonce TEXT, revoked_at INTEGER
);
CREATE INDEX password_resets_user ON password_resets(user_id, created_at);
