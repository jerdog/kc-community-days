-- Emailing the "Stay informed" list from the admin page (worker/mailings.js).
-- Additive only: existing subscribers stay subscribed (unsubscribed_at NULL).
ALTER TABLE subscribers ADD COLUMN unsubscribed_at TEXT;

-- One row per email an organizer writes in the admin.
CREATE TABLE IF NOT EXISTS mailings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL
);

-- Who each mailing goes to, fixed when it is created, and how each send went.
-- status: pending, sending (claimed by a send batch), sent, failed, skipped (unsubscribed before it went out).
CREATE TABLE IF NOT EXISTS mailing_deliveries (
  mailing_id INTEGER NOT NULL REFERENCES mailings(id),
  subscriber_id INTEGER NOT NULL,
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT,
  claimed_at TEXT,
  sent_at TEXT,
  PRIMARY KEY (mailing_id, subscriber_id)
);
CREATE INDEX IF NOT EXISTS mailing_deliveries_status ON mailing_deliveries (mailing_id, status);
