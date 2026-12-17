-- Accounts: a Minecraft name, a role from roles/roles.yml, a kind (staff from the bot, admin from create-admin).
CREATE TABLE accounts (
  name_key       TEXT PRIMARY KEY,          -- lower-case name, for lookups
  name           TEXT NOT NULL,             -- as written
  uuid           TEXT,
  role           TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('staff', 'admin')),
  admin_title    TEXT CHECK (admin_title IN ('founder', 'owner', 'other')),
  diary_url      TEXT,
  password_hash  TEXT NOT NULL,             -- pbkdf2-sha256$<rounds>$<salt>$<hash>, never the password
  password_set_at INTEGER NOT NULL,
  disabled       INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL,
  last_login_at  INTEGER NOT NULL DEFAULT 0
);

-- Sessions: only the SHA-256 of the cookie is stored.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  name_key   TEXT NOT NULL REFERENCES accounts(name_key) ON DELETE CASCADE,
  csrf       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_by_account ON sessions(name_key);

-- Failed sign-ins and bot calls, for the throttle. The address is stored as a salted hash.
CREATE TABLE failures (
  bucket TEXT NOT NULL,
  at     INTEGER NOT NULL
);
CREATE INDEX failures_by_bucket ON failures(bucket, at);
