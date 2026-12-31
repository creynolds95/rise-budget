-- Manual transaction templates: a saved merchant, account, category and last amount that
-- prefill the Add transaction sheet. Never read by sync, Surplus, budgets or reports.
CREATE TABLE txn_template (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES user(id),
  account_id    TEXT NOT NULL REFERENCES account(id),
  descriptor    TEXT NOT NULL,
  descriptor_key TEXT NOT NULL,            -- lower-cased descriptor, for the uniqueness check
  category_id   TEXT,
  amount_cents  INTEGER NOT NULL,          -- last amount used, always positive
  is_income     INTEGER NOT NULL DEFAULT 0,
  use_count     INTEGER NOT NULL DEFAULT 0,
  last_used_at  TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_txn_template_key ON txn_template(user_id, account_id, descriptor_key);
