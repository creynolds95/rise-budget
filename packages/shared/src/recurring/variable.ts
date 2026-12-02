import { dayNumber, dateFromDayNumber } from '../networth';
import { nextBusinessDay, weekday } from './calendar';
import { addMonths, parts, type Occurrence } from './detect';

/**
 * Variable bills: a monthly bill whose amount changes every time (water, energy) but whose date
 * keeps a pattern, so ordinary detection (steady amounts) never sees it. Pure.
 *
 * The date pattern is either the nth weekday of the month (the 3rd Wednesday) or a day-of-month
 * window (the 28th to the 30th). It only ever predicts a date and a typical amount; it never
 * moves money, and it is only used to list what is coming up.
 */

export type VariablePattern =
  { kind: 'nth-weekday'; weekday: number; nth: number } | { kind: 'day-window'; day: number };

export interface VariableBill {
  pattern: VariablePattern;
  nextExpectedDate: string;
  /** Median of the last three charges: a sensible guess, not a promise. */
  typicalAmountCents: number;
  categoryId: string | null;
  lastDate: string;
}

/** Charges needed, one per month, inside the lookback below. */
export const VARIABLE_MIN_CHARGES = 5;
/** Look at the last year of charges. */
export const VARIABLE_LOOKBACK_DAYS = 370;
/** A bill silent this long is no longer expected (one skipped month still passes). */
export const VARIABLE_STALE_DAYS = 62;
/** Days a day-of-month pattern may spread (28th to 30th is 2). Weekend shifts fit inside. */
export const VARIABLE_DAY_SPREAD = 4;

const monthIndex = (date: string) => parts(date).y * 12 + parts(date).m - 1;
const nthOf = (day: number) => Math.ceil(day / 7);

/** The `nth` (1-4) `wd` weekday of a month, as an ISO date. */
function nthWeekdayOf(y: number, m: number, wd: number, nth: number): string {
  const first = dayNumber(`${y}-${String(m).padStart(2, '0')}-01`);
  const offset = (wd - weekday(first) + 7) % 7;
  return dateFromDayNumber(first + offset + 7 * (nth - 1));
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;

/** The latest charge's category, if at least two charges share it. */
function establishedCategory(run: readonly Occurrence[]): string | null {
  const latest = [...run].reverse().find((o) => o.categoryId !== null)?.categoryId ?? null;
  if (latest === null) return null;
  return run.filter((o) => o.categoryId === latest).length >= 2 ? latest : null;
}

export function detectVariableBill(
  occurrences: readonly Occurrence[],
  today: string,
): VariableBill | null {
  const since = dayNumber(today) - VARIABLE_LOOKBACK_DAYS;
  const run = occurrences
    .filter((o) => o.amountCents > 0 && dayNumber(o.date) >= since)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (run.length < VARIABLE_MIN_CHARGES) return null;
  const last = run.at(-1) as Occurrence;
  if (dayNumber(today) - dayNumber(last.date) > VARIABLE_STALE_DAYS) return null;
  // One charge a month: two in a month is shopping at a store, not a bill.
  const months = new Set(run.map((o) => monthIndex(o.date)));
  if (months.size !== run.length) return null;

  const base = {
    typicalAmountCents: median(run.slice(-3).map((o) => o.amountCents)),
    categoryId: establishedCategory(run),
    lastDate: last.date,
  };
  const { y, m } = parts(addMonths(last.date, 1, 1));

  const first = run[0] as Occurrence;
  const wd = weekday(dayNumber(first.date));
  const nth = nthOf(parts(first.date).d);
  if (
    nth <= 4 &&
    run.every((o) => weekday(dayNumber(o.date)) === wd && nthOf(parts(o.date).d) === nth)
  ) {
    return {
      ...base,
      pattern: { kind: 'nth-weekday', weekday: wd, nth },
      nextExpectedDate: nthWeekdayOf(y, m, wd, nth),
    };
  }

  const days = run.map((o) => parts(o.date).d);
  if (Math.max(...days) - Math.min(...days) <= VARIABLE_DAY_SPREAD) {
    const day = median(days);
    // The 31st-short-month clamp, then a weekend or bank holiday moves to the next business day.
    return {
      ...base,
      pattern: { kind: 'day-window', day },
      nextExpectedDate: nextBusinessDay(addMonths(last.date, 1, day)),
    };
  }
  return null;
}
