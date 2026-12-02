import type { VariableBill } from '@rise/shared/recurring';
import { seriesId } from './recurring';
import { nowIso, type UserId } from './util';

export interface VariableBillRow {
  id: string;
  merchantNormalized: string;
  categoryId: string | null;
  typicalAmountCents: number;
  nextExpectedDate: string;
}

/**
 * Replace a user's variable bills with this refresh's. A row that did not change is not
 * rewritten (D1 write budget): only moved dates and amounts cost a write.
 */
export function replaceVariableBillsStmts(
  userId: UserId,
  db: D1Database,
  bills: readonly (VariableBill & { merchant: string })[],
): D1PreparedStatement[] {
  const now = nowIso();
  return [
    db
      .prepare(
        `DELETE FROM variable_bill WHERE user_id = ?1
         AND id NOT IN (SELECT value FROM json_each(?2))`,
      )
      .bind(userId, JSON.stringify(bills.map((b) => seriesId(userId, b.merchant)))),
    ...bills.map((b) =>
      db
        .prepare(
          `INSERT INTO variable_bill (id, user_id, merchant_normalized, category_id, pattern,
             typical_amount_cents, next_expected_date, updated_at)
           VALUES (?2, ?1, ?3, ?4, ?5, ?6, ?7, ?8)
           ON CONFLICT (id) DO UPDATE SET
             category_id = excluded.category_id, pattern = excluded.pattern,
             typical_amount_cents = excluded.typical_amount_cents,
             next_expected_date = excluded.next_expected_date, updated_at = excluded.updated_at
           WHERE variable_bill.user_id = ?1 AND (
             variable_bill.category_id IS NOT excluded.category_id
             OR variable_bill.pattern IS NOT excluded.pattern
             OR variable_bill.typical_amount_cents IS NOT excluded.typical_amount_cents
             OR variable_bill.next_expected_date IS NOT excluded.next_expected_date)`,
        )
        .bind(
          userId,
          seriesId(userId, b.merchant),
          b.merchant,
          b.categoryId,
          JSON.stringify(b.pattern),
          b.typicalAmountCents,
          b.nextExpectedDate,
          now,
        ),
    ),
  ];
}

export async function listVariableBills(
  userId: UserId,
  db: D1Database,
): Promise<VariableBillRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, merchant_normalized, category_id, typical_amount_cents, next_expected_date
       FROM variable_bill WHERE user_id = ?1 ORDER BY next_expected_date, merchant_normalized`,
    )
    .bind(userId)
    .all<{
      id: string;
      merchant_normalized: string;
      category_id: string | null;
      typical_amount_cents: number;
      next_expected_date: string;
    }>();
  return results.map((r) => ({
    id: r.id,
    merchantNormalized: r.merchant_normalized,
    categoryId: r.category_id,
    typicalAmountCents: r.typical_amount_cents,
    nextExpectedDate: r.next_expected_date,
  }));
}
