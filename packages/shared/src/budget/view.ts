import type { CategoryGroupKind, RolloverPolicy, SpendShape } from '../schemas/enums';
import { categoryMath } from './category';
import { assertCents, sumCents, type Cents } from './money';
import { paceFor, type PaceResult } from './pace';
import { pace, type IsoDate, type Pace, type PeriodId } from './period';
import { pool } from './pool';

export interface ViewCategoryInput {
  categoryId: string;
  groupKind: CategoryGroupKind;
  rolloverPolicy: RolloverPolicy;
  spendShape: SpendShape;
  typicalPostDay: number | null;
  /** A savings commitment: reserved in the plan, but its movement is not spending. */
  isSavings?: boolean;
  carriedInCents: Cents;
  plannedCents: Cents;
  spentCents: Cents;
}

export interface PeriodViewInput {
  periodId: PeriodId;
  today: IsoDate;
  expectedIncomeCents: Cents;
  categories: readonly ViewCategoryInput[];
  /**
   * Money taken out of savings this month (gross withdrawals, positive). It funds the month:
   * it adds to what is left to budget, but is never income.
   */
  savingsWithdrawnCents?: Cents;
}

export interface ViewCategory extends ViewCategoryInput {
  availableCents: Cents;
  remainingCents: Cents;
  /** Null for income categories — pace is about spending. */
  pace: PaceResult | null;
}

export interface PeriodView {
  periodId: PeriodId;
  pace: Pace;
  poolCents: Cents;
  expectedIncomeCents: Cents;
  actualIncomeCents: Cents;
  totals: { plannedCents: Cents; availableCents: Cents; spentCents: Cents; remainingCents: Cents };
  /** The month's savings: what was committed and what actually moved in, net of withdrawals. */
  savings: { plannedCents: Cents; netMovedCents: Cents; withdrawnCents: Cents };
  categories: ViewCategory[];
}

/**
 * Everything the Budget tab shows for one month, composed from the engine. Pure, so the
 * client can recompute it optimistically and get exactly what the server returns.
 *
 * Until recurring detection lands (T31), a fixed-shape bill counts as posted once anything
 * has been spent in its category this period.
 */
export function buildPeriodView(input: PeriodViewInput): PeriodView {
  const p = pace(input.periodId, input.today);
  const categories: ViewCategory[] = input.categories.map((c) => {
    const math = categoryMath(c);
    return {
      ...c,
      availableCents: math.availableCents,
      remainingCents: math.remainingCents,
      pace:
        c.groupKind === 'expense'
          ? paceFor(
              {
                spendShape: c.spendShape,
                availableCents: math.availableCents,
                spentCents: c.spentCents,
                billPosted: c.spentCents > 0,
                typicalPostDay: c.typicalPostDay,
              },
              p,
            )
          : null,
    };
  });
  const expense = categories.filter((c) => c.groupKind === 'expense');
  const spending = expense.filter((c) => !c.isSavings);
  const savings = expense.filter((c) => c.isSavings);
  const withdrawn =
    savings.length > 0 ? assertCents(input.savingsWithdrawnCents ?? 0, 'savingsWithdrawnCents') : 0;
  const income = categories.filter((c) => c.groupKind === 'income');
  // The income line (what Paychecks is planned for) is the anticipated income; the stored
  // period figure only stands in for a month with no income planned yet.
  const plannedIncome = sumCents(income.map((c) => c.plannedCents));
  const expectedIncomeCents = plannedIncome > 0 ? plannedIncome : input.expectedIncomeCents;
  return {
    periodId: input.periodId,
    pace: p,
    poolCents:
      pool({
        expectedIncomeCents,
        plannedCents: expense.map((c) => c.plannedCents),
      }) + withdrawn,
    expectedIncomeCents,
    actualIncomeCents: -sumCents(income.map((c) => c.spentCents)),
    // Spending only: the savings commitment is reserved in the pool and shown once, as its own
    // tile (`savings`), so it is neither planned, spent nor "left" here.
    totals: {
      plannedCents: sumCents(spending.map((c) => c.plannedCents)),
      availableCents: sumCents(spending.map((c) => c.availableCents)),
      spentCents: sumCents(spending.map((c) => c.spentCents)),
      remainingCents: sumCents(spending.map((c) => c.remainingCents)),
    },
    savings: {
      plannedCents: sumCents(savings.map((c) => c.plannedCents)),
      netMovedCents: sumCents(savings.map((c) => c.spentCents)),
      withdrawnCents: withdrawn,
    },
    categories,
  };
}
