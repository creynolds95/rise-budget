import type { RolloverPolicy } from '../schemas/enums';
import { categoryMath } from './category';
import { assertCents, roundToDollar, type Cents } from './money';
import { nextPeriod, type PeriodId } from './period';

/**
 * Live rollover (owner, 2026-10-01). There is no closing: every month's carry-in is worked out
 * from the month before, so the 1st rolls over on its own and a late recategorisation flows
 * forward into every later month. The chain starts at `ROLLOVER_START`; nothing carries into
 * it or out of any month before it (those are history). Income never rolls: a month that
 * earned more or less than planned changes nothing about the next one.
 */
export const ROLLOVER_START: PeriodId = '2026-10';

/**
 * Only a `roll` category carries, surplus or deficit. Any other category starts every month
 * fresh: its leftover and its overspend both stay in the month they happened in.
 */
export function computeCarryOut(policy: RolloverPolicy, remainingCents: Cents): Cents {
  assertCents(remainingCents, 'remainingCents');
  return policy === 'roll' ? remainingCents : 0;
}

function wholeDollarRemaining(c: MonthCategory): Cents {
  const { availableCents, spentCents } = categoryMath(c);
  return roundToDollar(availableCents) - roundToDollar(spentCents);
}

export interface MonthCategory {
  categoryId: string;
  rolloverPolicy: RolloverPolicy;
  carriedInCents: Cents;
  plannedCents: Cents;
  spentCents: Cents;
}

/**
 * What one month passes to the next, per category. Expense categories only. The carry is worked
 * out at the whole-dollar level the budget pill shows (owner, 2026-11-30): round(available) −
 * round(spent), half away from zero, so a $2 plan with a $1.60 charge carries $0, not $0.40,
 * and carried amounts are always whole dollars.
 */
export function computeMonthEnd(
  categories: readonly MonthCategory[],
): { categoryId: string; carriedInCents: Cents }[] {
  return categories.map((c) => ({
    categoryId: c.categoryId,
    carriedInCents: computeCarryOut(c.rolloverPolicy, wholeDollarRemaining(c)),
  }));
}

export interface ChainCategory {
  categoryId: string;
  rolloverPolicy: RolloverPolicy;
  plannedCents: Cents;
  spentCents: Cents;
  /**
   * A forgiven deficit (SPEC §2.8). It only ever lifts a negative carry-in toward zero; see
   * `applyForgiveness`.
   */
  adjustCents: Cents;
}

export interface ChainMonth {
  periodId: PeriodId;
  categories: readonly ChainCategory[];
}

export interface RolledInto {
  periodId: PeriodId;
  /** Carry-in per category for this month, adjustments included. */
  carriedIn: Map<string, Cents>;
}

/**
 * SPEC §2.8: a forgiveness was written to bring a deficit up to zero, never to create money.
 * The carry is live, so the deficit it forgave can later shrink (a recategorisation) or vanish
 * (the category stops rolling, so carries 0). The adjustment is therefore capped every read at
 * whatever deficit is there now: carry + min(adjust, max(0, −carry)). A non-`roll` category's
 * carry is always 0, so it gets nothing from an old forgiveness either. (A negative
 * adjustment, which forgiveness never writes, passes through as it is.)
 */
export function applyForgiveness(carriedCents: Cents, adjustCents: Cents): Cents {
  assertCents(adjustCents, 'adjustCents');
  return carriedCents + Math.min(adjustCents, Math.max(0, -carriedCents));
}

/**
 * Walk the chain: what every month in `months` starts with. `months` runs from the chain start,
 * contiguous and ascending; the first month starts from nothing, so an adjustment on it
 * has nothing to lift. The same categories should appear in every month.
 *
 * A month only rolls over once it has ended: months from `current` on pass nothing forward, so
 * every month after `current` starts from zero, as if the month before had zeroed out (owner,
 * 2026-11-29). The real carry applies on the 1st. Unspent plans are never projected forward.
 * Without `current`, every month counts as ended.
 */
export function rollChain(months: readonly ChainMonth[], current?: PeriodId): RolledInto[] {
  const out: RolledInto[] = [];
  let carried = new Map<string, Cents>();
  let expected = months[0]?.periodId;
  for (const m of months) {
    if (m.periodId !== expected) throw new RangeError(`expected ${expected}, got ${m.periodId}`);
    const withCarry = new Map(
      m.categories.map((c) => [
        c.categoryId,
        applyForgiveness(carried.get(c.categoryId) ?? 0, c.adjustCents),
      ]),
    );
    out.push({ periodId: m.periodId, carriedIn: withCarry });
    expected = nextPeriod(m.periodId);
    if (current !== undefined && m.periodId >= current) {
      carried = new Map();
      continue;
    }
    carried = new Map(
      computeMonthEnd(
        m.categories.map((c) => ({
          categoryId: c.categoryId,
          rolloverPolicy: c.rolloverPolicy,
          carriedInCents: withCarry.get(c.categoryId) as Cents,
          plannedCents: c.plannedCents,
          spentCents: c.spentCents,
        })),
      ).map((c) => [c.categoryId, c.carriedInCents]),
    );
  }
  return out;
}
