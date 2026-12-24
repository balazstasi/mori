-- Times are milliseconds since 1970. Amounts are US cents.
CREATE TABLE promises (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  -- pending: waiting for the card. active. settling: Stripe is being told. Then one of:
  -- kept, broken, released (money returned without a verdict), withdrawn, cancelled (never paid).
  status TEXT NOT NULL,
  outcome TEXT,
  -- What was taken, or is about to be while settling.
  charge INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL,
  days INTEGER NOT NULL,
  session_id TEXT NOT NULL,
  checkout_url TEXT NOT NULL,
  -- Where this server is reached, for links in emails, and the secret in the withdrawal link.
  origin TEXT NOT NULL,
  withdraw_key TEXT NOT NULL UNIQUE,
  payment_intent TEXT,
  -- Of the card, because not every country has a right to withdraw.
  country TEXT,
  email TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  ends_at INTEGER,
  capture_before INTEGER,
  last_check_in INTEGER,
  off_since INTEGER,
  off_used INTEGER NOT NULL DEFAULT 0,
  -- Set once a warning email went out: why, and when the money is taken.
  reason TEXT,
  deadline INTEGER
);
CREATE INDEX promises_open ON promises (status) WHERE status IN ('pending', 'active', 'settling');

-- When the timer last ran, so an outage of this server can be told apart from a quiet phone.
CREATE TABLE timer (id INTEGER PRIMARY KEY CHECK (id = 1), last_run INTEGER NOT NULL);
