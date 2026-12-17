PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','recipient')),
  account_status TEXT NOT NULL DEFAULT 'active' CHECK(account_status IN ('active','inactive')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  sender_name TEXT NOT NULL,
  sender_category TEXT NOT NULL CHECK(sender_category IN (
    'Kelas 1','Kelas 2','Kelas 3','Mahasiswa','Alumni','Magang','Staf/Pengurus'
  )),
  recipient_id TEXT NOT NULL REFERENCES users(id),
  message_content TEXT NOT NULL,
  message_status TEXT NOT NULL DEFAULT 'pending' CHECK(message_status IN ('pending','released','trash')),
  submitted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  released_at TEXT,
  deleted_at TEXT,
  released_by TEXT REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_messages_status_date ON messages(message_status, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_recipient_status ON messages(recipient_id, message_status, released_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_category ON messages(sender_category, message_status);
CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS admin_logs (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  message_id TEXT,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS submission_limits (
  ip_hash TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);