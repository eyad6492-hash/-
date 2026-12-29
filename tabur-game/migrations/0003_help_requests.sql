-- Help requests carry a name and a description; an administrator can hand out a temporary password. Adds only.
ALTER TABLE password_requests ADD COLUMN player_name TEXT;
ALTER TABLE password_requests ADD COLUMN details TEXT;
ALTER TABLE users ADD COLUMN temp_until INTEGER;   -- set while the password is a temporary one from the management: must be replaced, stops at this time
