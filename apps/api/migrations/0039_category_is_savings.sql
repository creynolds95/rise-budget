-- A savings category is a commitment, not a spending line: its plan is the amount set aside
-- each month, its "spent" is the month's net moved in (deposits minus withdrawals), and it
-- never carries a surplus or deficit into the next month. Off for every existing category.
ALTER TABLE category ADD COLUMN is_savings INTEGER NOT NULL DEFAULT 0;
