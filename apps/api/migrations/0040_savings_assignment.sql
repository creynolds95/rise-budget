-- A savings withdrawal can be assigned to the category it paid for. Assigning raises that
-- category's plan for the withdrawal's month by the amount (done in the same batch as this row,
-- so the plan, the carry chain and every report read the real allocation). One assignment per
-- withdrawal. Keyed on the transaction, not the split: splits are rebuilt when a transaction is
-- recategorised. No foreign keys on txn or category so neither deletion is blocked; a row whose
-- withdrawal has changed or gone is shown as stale until the owner removes it.
CREATE TABLE savings_assignment (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES user(id),
  txn_id       TEXT NOT NULL,
  category_id  TEXT NOT NULL,
  period_id    TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  created_at   TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_savings_assignment_txn ON savings_assignment(user_id, txn_id);
CREATE INDEX ix_savings_assignment_period ON savings_assignment(user_id, period_id);
CREATE INDEX ix_savings_assignment_category ON savings_assignment(user_id, category_id, period_id);
