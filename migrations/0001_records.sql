-- Provably: anonymous scan summaries and "Is this right?" answers (src/worker/records.ts).
-- Nothing about visitors is stored: no IP address, no user agent, dates to the day only.
-- Apply: npx wrangler d1 migrations apply provably-records --remote   (docs/OWNER-SETUP.md)

CREATE TABLE IF NOT EXISTS scan_records (
  repo       TEXT NOT NULL,          -- public repo, "owner/name" lowercase
  head_sha   TEXT NOT NULL,          -- the scanned HEAD commit
  scanned_at TEXT NOT NULL,          -- day of the fresh scan (YYYY-MM-DD)
  depth      TEXT,                   -- standard | deep | max (from the summary)
  summary    TEXT,                   -- JSON summary from the report page (src/engine/record.ts), first write wins
  summary_at TEXT,                   -- day the summary arrived
  PRIMARY KEY (repo, head_sha)
);

CREATE TABLE IF NOT EXISTS feedback (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  repo       TEXT NOT NULL,
  head_sha   TEXT NOT NULL,
  answer     TEXT NOT NULL CHECK (answer IN ('right', 'more-ai', 'less-ai')),
  maintainer INTEGER NOT NULL DEFAULT 0,   -- "I maintain this repo" (unverified)
  likelihood INTEGER,                      -- the AI likelihood the page showed
  created_at TEXT NOT NULL                 -- day only
);

CREATE INDEX IF NOT EXISTS feedback_repo ON feedback (repo, head_sha);
