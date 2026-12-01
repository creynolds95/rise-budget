import { resolvePlanned } from '@rise/shared/budget';
import { AssignSavingsBody, PeriodId } from '@rise/shared/schemas';
import { Hono } from 'hono';
import {
  addPlannedStmt,
  deleteSavingsAssignmentStmt,
  ensurePeriodStmt,
  getCategory,
  getGroup,
  insertSavingsAssignmentStmt,
  listAllocations,
  listSavingsAssignments,
  planDefaultOf,
  savingsWithdrawalOf,
  writeAudit,
} from '../db';
import type { AppEnv } from '../env';
import { AppError } from '../lib/errors';
import { body } from '../lib/validate';

/**
 * Assigning a savings withdrawal to the category it paid for. The owner confirms each one; it
 * raises that category's plan for the withdrawal's month by the amount, in one batch with the
 * record, so the Budget, the carry chain and every report read an ordinary allocation.
 * The withdrawal already added to Left to budget as funding; the plan rise uses that funding up,
 * so Left to budget falls back by the amount (what the owner did by hand before).
 */
export const savingsAssignments = new Hono<AppEnv>();

savingsAssignments.get('/', async (c) => {
  const userId = c.get('userId');
  const q = c.req.query();
  const periodId = q.period ? PeriodId.safeParse(q.period) : null;
  if (periodId && !periodId.success) throw new AppError(400, 'BAD_REQUEST', 'Bad period');
  return c.json(
    await listSavingsAssignments(userId, c.env.DB, {
      ...(periodId?.success ? { periodId: periodId.data } : {}),
      ...(q.category ? { categoryId: q.category } : {}),
      ...(q.txn ? { txnId: q.txn } : {}),
    }),
  );
});

savingsAssignments.put('/', async (c) => {
  const userId = c.get('userId');
  const db = c.env.DB;
  const b = await body(c, AssignSavingsBody);
  const withdrawal = await savingsWithdrawalOf(userId, db, b.txnId);
  if (!withdrawal) throw new AppError(400, 'BAD_REQUEST', 'That is not a withdrawal from savings');
  const amountCents = b.amountCents ?? withdrawal.cents;
  if (amountCents > withdrawal.cents)
    throw new AppError(400, 'BAD_REQUEST', 'More than the withdrawal');
  const target = await getCategory(userId, db, b.categoryId);
  if (!target || target.archivedAt) throw new AppError(404, 'NOT_FOUND', 'Category not found');
  const group = await getGroup(userId, db, target.groupId);
  if (!target.budgeted || target.isSavings || group?.kind !== 'expense')
    throw new AppError(400, 'BAD_REQUEST', 'Pick a budgeted spending category');

  const [existing] = await listSavingsAssignments(userId, db, { txnId: b.txnId });
  const { stmts } = await planMoves(db, userId, [
    ...(existing
      ? [
          {
            periodId: existing.periodId,
            categoryId: existing.categoryId,
            deltaCents: -existing.amountCents,
          },
        ]
      : []),
    { periodId: withdrawal.periodId, categoryId: b.categoryId, deltaCents: amountCents },
  ]);
  await db.batch([
    ensurePeriodStmt(userId, db, withdrawal.periodId),
    ...stmts,
    ...(existing ? [deleteSavingsAssignmentStmt(userId, db, existing.id)] : []),
    insertSavingsAssignmentStmt(userId, db, {
      txnId: b.txnId,
      categoryId: b.categoryId,
      periodId: withdrawal.periodId,
      amountCents,
    }),
  ]);
  await writeAudit(userId, db, 'savings.assigned', {
    type: 'txn',
    id: b.txnId,
    detail: { categoryId: b.categoryId, periodId: withdrawal.periodId, amountCents },
  });
  const [saved] = await listSavingsAssignments(userId, db, { txnId: b.txnId });
  return c.json(saved);
});

savingsAssignments.delete('/:id', async (c) => {
  const userId = c.get('userId');
  const db = c.env.DB;
  const id = c.req.param('id');
  const found = (await listSavingsAssignments(userId, db)).find((a) => a.id === id);
  if (!found) throw new AppError(404, 'NOT_FOUND', 'Assignment not found');
  const { stmts } = await planMoves(db, userId, [
    { periodId: found.periodId, categoryId: found.categoryId, deltaCents: -found.amountCents },
  ]);
  await db.batch([...stmts, deleteSavingsAssignmentStmt(userId, db, id)]);
  await writeAudit(userId, db, 'savings.unassigned', {
    type: 'txn',
    id: found.txnId,
    detail: {
      categoryId: found.categoryId,
      periodId: found.periodId,
      amountCents: found.amountCents,
    },
  });
  return c.body(null, 204);
});

interface Move {
  periodId: string;
  categoryId: string;
  deltaCents: number;
}

/**
 * Plan changes as statements. A new allocation row starts from the month's resolved plan so
 * creating it moves nothing (SPEC §2.9). A removal never takes a plan below zero: if the owner
 * has since lowered it, only what is left comes back out.
 */
async function planMoves(db: D1Database, userId: string, moves: Move[]) {
  const cats = new Map<string, Awaited<ReturnType<typeof getCategory>>>();
  const rows = new Map<string, Awaited<ReturnType<typeof listAllocations>>>();
  for (const m of moves) {
    if (!cats.has(m.categoryId))
      cats.set(m.categoryId, await getCategory(userId, db, m.categoryId));
    if (!rows.has(m.periodId)) rows.set(m.periodId, await listAllocations(userId, db, m.periodId));
  }
  // What each (month, category) plan is as the statements run in order.
  const running = new Map<string, number>();
  const stmts: D1PreparedStatement[] = [];
  for (const m of moves) {
    const key = `${m.periodId}:${m.categoryId}`;
    const cat = cats.get(m.categoryId);
    const row = rows.get(m.periodId)?.find((r) => r.category_id === m.categoryId);
    const resolved = resolvePlanned(undefined, cat ? planDefaultOf(cat) : null, m.periodId);
    const had = Boolean(row) || running.has(key);
    const now = running.get(key) ?? (row ? row.planned_cents : resolved);
    const delta = m.deltaCents < 0 ? -Math.min(-m.deltaCents, Math.max(0, now)) : m.deltaCents;
    stmts.push(addPlannedStmt(userId, db, m.periodId, m.categoryId, delta, had ? 0 : resolved));
    running.set(key, now + delta);
  }
  return { stmts };
}
