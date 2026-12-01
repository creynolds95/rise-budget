import { SavingsAssignment } from '@rise/shared/schemas';
import { newId, nowIso, type UserId } from './util';

interface Row {
  id: string;
  txn_id: string;
  category_id: string;
  period_id: string;
  amount_cents: number;
  created_at: string;
  posted_at: string | null;
  stale: number;
}

const toAssignment = (r: Row): SavingsAssignment =>
  SavingsAssignment.parse({
    id: r.id,
    txnId: r.txn_id,
    categoryId: r.category_id,
    periodId: r.period_id,
    amountCents: r.amount_cents,
    postedAt: r.posted_at,
    createdAt: r.created_at,
    stale: r.stale === 1,
  });

/**
 * Assignments, newest first, optionally narrowed to one month, one funded category or one
 * withdrawal. `stale` means the withdrawal is no longer a live savings withdrawal of at least
 * the assigned amount (recategorised, dropped, or its amount changed).
 */
export async function listSavingsAssignments(
  userId: UserId,
  db: D1Database,
  filter: { periodId?: string; categoryId?: string; txnId?: string } = {},
): Promise<SavingsAssignment[]> {
  const { results } = await db
    .prepare(
      `SELECT a.id, a.txn_id, a.category_id, a.period_id, a.amount_cents, a.created_at,
         (SELECT t.posted_at FROM txn t WHERE t.user_id = a.user_id AND t.id = a.txn_id) AS posted_at,
         CASE WHEN COALESCE((
           SELECT -SUM(s.amount_cents) FROM split s
           JOIN txn t ON t.id = s.txn_id AND t.user_id = s.user_id
           JOIN category c ON c.id = s.category_id AND c.user_id = s.user_id
           WHERE s.user_id = a.user_id AND s.txn_id = a.txn_id AND c.is_savings = 1
             AND c.budgeted = 1 AND s.amount_cents < 0 AND t.review_state != 'dropped'
         ), 0) >= a.amount_cents THEN 0 ELSE 1 END AS stale
       FROM savings_assignment a
       WHERE a.user_id = ?1
         AND (?2 IS NULL OR a.period_id = ?2)
         AND (?3 IS NULL OR a.category_id = ?3)
         AND (?4 IS NULL OR a.txn_id = ?4)
       ORDER BY a.created_at DESC`,
    )
    .bind(userId, filter.periodId ?? null, filter.categoryId ?? null, filter.txnId ?? null)
    .all<Row>();
  return results.map(toAssignment);
}

/** A transaction's savings money going out: the withdrawn amount (positive) and its month. */
export async function savingsWithdrawalOf(
  userId: UserId,
  db: D1Database,
  txnId: string,
): Promise<{ cents: number; periodId: string } | null> {
  const row = await db
    .prepare(
      `SELECT -SUM(s.amount_cents) AS cents, MIN(s.period_id) AS period_id
       FROM split s
       JOIN txn t ON t.id = s.txn_id AND t.user_id = s.user_id
       JOIN category c ON c.id = s.category_id AND c.user_id = s.user_id
       WHERE s.user_id = ?1 AND s.txn_id = ?2 AND c.is_savings = 1 AND c.budgeted = 1
         AND s.amount_cents < 0 AND t.review_state != 'dropped'`,
    )
    .bind(userId, txnId)
    .first<{ cents: number | null; period_id: string | null }>();
  return row?.cents && row.period_id ? { cents: row.cents, periodId: row.period_id } : null;
}

export function insertSavingsAssignmentStmt(
  userId: UserId,
  db: D1Database,
  a: { txnId: string; categoryId: string; periodId: string; amountCents: number },
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO savings_assignment (id, user_id, txn_id, category_id, period_id, amount_cents, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    )
    .bind(newId(), userId, a.txnId, a.categoryId, a.periodId, a.amountCents, nowIso());
}

export function deleteSavingsAssignmentStmt(
  userId: UserId,
  db: D1Database,
  id: string,
): D1PreparedStatement {
  return db
    .prepare('DELETE FROM savings_assignment WHERE user_id = ?1 AND id = ?2')
    .bind(userId, id);
}
