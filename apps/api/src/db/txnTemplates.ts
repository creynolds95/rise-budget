import { TxnTemplate, type SaveTxnTemplateBody } from '@rise/shared/schemas';
import { newId, nowIso, type UserId } from './util';

interface Row {
  id: string;
  account_id: string;
  descriptor: string;
  category_id: string | null;
  amount_cents: number;
  is_income: number;
  use_count: number;
}

const toTemplate = (r: Row): TxnTemplate =>
  TxnTemplate.parse({
    id: r.id,
    accountId: r.account_id,
    descriptor: r.descriptor,
    categoryId: r.category_id,
    amountCents: r.amount_cents,
    income: r.is_income === 1,
    useCount: r.use_count,
  });

/** Most used first, then most recent. */
export async function listTxnTemplates(userId: UserId, db: D1Database): Promise<TxnTemplate[]> {
  const { results } = await db
    .prepare(
      `SELECT id, account_id, descriptor, category_id, amount_cents, is_income, use_count
       FROM txn_template WHERE user_id = ?1 ORDER BY use_count DESC, last_used_at DESC LIMIT 50`,
    )
    .bind(userId)
    .all<Row>();
  return results.map(toTemplate);
}

/** Save, or refresh the one with the same merchant and account (last amount and category win). */
export async function saveTxnTemplate(
  userId: UserId,
  db: D1Database,
  t: SaveTxnTemplateBody,
): Promise<void> {
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO txn_template
         (id, user_id, account_id, descriptor, descriptor_key, category_id, amount_cents,
          is_income, use_count, last_used_at, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)
       ON CONFLICT (user_id, account_id, descriptor_key) DO UPDATE SET
         descriptor = excluded.descriptor, category_id = excluded.category_id,
         amount_cents = excluded.amount_cents, is_income = excluded.is_income,
         use_count = txn_template.use_count + excluded.use_count, last_used_at = excluded.last_used_at`,
    )
    .bind(
      newId(),
      userId,
      t.accountId,
      t.descriptor,
      t.descriptor.toLowerCase(),
      t.categoryId,
      t.amountCents,
      t.income ? 1 : 0,
      t.used ? 1 : 0,
      now,
    )
    .run();
}

export async function deleteTxnTemplate(
  userId: UserId,
  db: D1Database,
  id: string,
): Promise<boolean> {
  const r = await db
    .prepare('DELETE FROM txn_template WHERE user_id = ?1 AND id = ?2')
    .bind(userId, id)
    .run();
  return (r.meta.changes ?? 0) > 0;
}
