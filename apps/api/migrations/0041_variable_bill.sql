-- Variable bills: a monthly bill whose amount changes each time but whose date has a pattern
-- (the 3rd Wednesday, the 28th to 30th). Derived by the recurring refresh and read only by the
-- Dashboard's Coming up. Kept apart from `recurring_series` so nothing else (Surplus, the
-- Recurring page, missed-charge notes) ever sees it.
CREATE TABLE variable_bill (
  id                   TEXT PRIMARY KEY,   -- user_id|merchant_normalized
  user_id              TEXT NOT NULL REFERENCES user(id),
  merchant_normalized  TEXT NOT NULL,
  category_id          TEXT,
  pattern              TEXT NOT NULL,      -- JSON: nth-weekday or day-window
  typical_amount_cents INTEGER NOT NULL,
  next_expected_date   TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);
CREATE INDEX ix_variable_bill_user ON variable_bill(user_id);
