-- Only test promises existed before cards were saved, so they are not carried over.
DROP TABLE promises;

-- One per phone that added a card. The phone's token belongs to it, and so do its promises.
CREATE TABLE cards (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  -- pending: Stripe's page is open. ready. removed: nothing about the person is left here.
  status TEXT NOT NULL,
  session_id TEXT NOT NULL,
  checkout_url TEXT NOT NULL,
  -- Where this server is reached, for links in emails.
  origin TEXT NOT NULL,
  customer TEXT,
  payment_method TEXT,
  -- The same for one card on every phone, so an unpaid promise follows it.
  fingerprint TEXT,
  name TEXT,
  email TEXT,
  -- Not every country has a right to withdraw.
  country TEXT,
  created_at INTEGER NOT NULL,
  used_at INTEGER NOT NULL
);

-- Times are milliseconds since 1970. Amounts are US cents.
CREATE TABLE promises (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES cards (id),
  -- pending: the bank wants the owner to confirm the hold. active. settling: Stripe is being told.
  -- unpaid: the saved card refused, so the owner has to pay. Then one of: kept, broken, released
  -- (money returned without a verdict), withdrawn, cancelled (never started).
  status TEXT NOT NULL,
  outcome TEXT,
  -- What was taken, or is owed while settling and unpaid.
  charge INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL,
  days INTEGER NOT NULL,
  -- Short promises hold the money from the start. Long ones charge the saved card when broken.
  held INTEGER NOT NULL,
  -- The secret in the links to withdraw and to pay.
  key TEXT NOT NULL UNIQUE,
  -- A Stripe page that waits for the owner, to confirm a hold or to pay.
  session_id TEXT,
  checkout_url TEXT,
  payment_intent TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  ends_at INTEGER,
  -- When the hold runs out. Without a hold, when to stop trying to reach the owner.
  capture_before INTEGER,
  last_check_in INTEGER,
  off_since INTEGER,
  off_used INTEGER NOT NULL DEFAULT 0,
  -- Set once a warning email went out: why, and when the money is taken.
  reason TEXT,
  deadline INTEGER
);
CREATE UNIQUE INDEX one_open_promise ON promises (card_id) WHERE status IN ('pending', 'active', 'settling', 'unpaid');
