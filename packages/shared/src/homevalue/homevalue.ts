/**
 * Pure rules for the monthly home-value refresh (RentCast's property valuation). No I/O: the
 * Worker fetches, these decide. Money is integer cents.
 */

/** A new value more than this far from the current one waits for the owner instead of applying. */
export const HOME_VALUE_MAX_SWING = 0.25;

/** Hard cap on requests per UTC month, scheduled and manual together (the free plan allows 50). */
export const MONTHLY_REQUEST_CAP = 50;

/** Days of the month the schedule asks on, besides the last day. */
export const SCHEDULED_DAYS = [5, 10, 15, 20, 25] as const;

/** Whether `today` (YYYY-MM-DD) is a scheduled day: the 5th, 10th, 15th, 20th, 25th or last day. */
export function isScheduledDay(today: string): boolean {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d === last || (SCHEDULED_DAYS as readonly number[]).includes(d);
}

/** The valuation's point estimate as whole-dollar cents, or null when the reply has no usable one. */
export function parseAvmPrice(json: unknown): number | null {
  if (typeof json !== 'object' || json === null) return null;
  const price = (json as { price?: unknown }).price;
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return null;
  return Math.round(price) * 100;
}

export function decideHomeValue(
  currentCents: number | null,
  nextCents: number,
): 'apply' | 'unchanged' | 'hold' {
  if (!currentCents || currentCents <= 0) return 'apply';
  if (nextCents === currentCents) return 'unchanged';
  const swing = Math.abs(nextCents - currentCents) / currentCents;
  return swing > HOME_VALUE_MAX_SWING ? 'hold' : 'apply';
}

/** Requests already made in the month of `today` (YYYY-MM-DD, UTC). */
export function callsThisMonth(calls: readonly string[], today: string): number {
  return calls.filter((d) => d.slice(0, 7) === today.slice(0, 7)).length;
}

export function refreshAllowed(calls: readonly string[], today: string): boolean {
  return callsThisMonth(calls, today) < MONTHLY_REQUEST_CAP;
}

/** Whether the nightly step should ask: on, addressed, a scheduled day not yet asked today, budget left. */
export function needsScheduledRefresh(
  s: { auto: boolean; address: string; calls: readonly string[] },
  today: string,
): boolean {
  return (
    s.auto &&
    s.address.trim().length > 0 &&
    isScheduledDay(today) &&
    !s.calls.includes(today) &&
    refreshAllowed(s.calls, today)
  );
}
