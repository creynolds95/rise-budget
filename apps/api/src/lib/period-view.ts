import {
  buildPeriodView,
  resolvePlanned,
  type PeriodView,
  type ViewCategoryInput,
} from '@rise/shared/budget';
import type { Period } from '@rise/shared/schemas';
import {
  blankPeriod,
  getPeriod,
  getUser,
  listAllocations,
  listCategories,
  listGroups,
  planDefaultOf,
  savingsWithdrawnCents,
  spentByCategory,
} from '../db';
import type { Env } from '../env';
import { localToday } from './dates';
import { loadRollover } from './rollover';

export interface LoadedPeriod {
  period: Period;
  view: PeriodView;
}

/** Reads everything one month needs and hands it to the pure engine. */
export async function loadPeriodView(
  env: Env,
  userId: string,
  periodId: string,
): Promise<LoadedPeriod> {
  const db = env.DB;
  const [user, period, rolled, groups, categories, allocations, spent] = await Promise.all([
    getUser(userId, db),
    getPeriod(userId, db, periodId),
    loadRollover(env, userId, periodId).then((r) => r.get(periodId)),
    listGroups(userId, db),
    listCategories(userId, db),
    listAllocations(userId, db, periodId),
    spentByCategory(userId, db, periodId),
  ]);
  const p = period ?? blankPeriod(periodId);
  const kind = new Map(groups.map((g) => [g.id, g.kind]));
  const alloc = new Map(allocations.map((a) => [a.category_id, a]));
  const inputs: ViewCategoryInput[] = categories.map((c) => ({
    categoryId: c.id,
    groupKind: kind.get(c.groupId) ?? 'expense',
    rolloverPolicy: c.isSavings ? 'return_to_pool' : c.rolloverPolicy,
    isSavings: c.isSavings,
    spendShape: c.spendShape,
    typicalPostDay: c.typicalPostDay,
    carriedInCents: rolled?.carriedIn.get(c.id) ?? 0,
    plannedCents: resolvePlanned(
      alloc.has(c.id) ? { plannedCents: alloc.get(c.id)?.planned_cents ?? 0 } : undefined,
      planDefaultOf(c),
      periodId,
    ),
    spentCents: spent.get(c.id) ?? 0,
  }));
  const withdrawn = categories.some((c) => c.isSavings && c.budgeted)
    ? await savingsWithdrawnCents(userId, db, periodId)
    : 0;
  const view = buildPeriodView({
    savingsWithdrawnCents: withdrawn,
    periodId,
    today: localToday(user?.timezone ?? 'America/Chicago'),
    expectedIncomeCents: p.expectedIncomeCents,
    categories: inputs,
  });
  return { period: p, view };
}
