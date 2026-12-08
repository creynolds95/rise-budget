/**
 * Pure rules for the monthly home-value refresh (RentCast's property valuation). No I/O: the
 * Worker fetches, these decide. Money is integer cents.
 */

/** A new value more than this far from the current one waits for the owner instead of applying. */
export const HOME_VALUE_MAX_SWING = 0.25;

/** Requests per UTC month, scheduled and manual together. The free plan allows 50. */
export const MANUAL_REFRESHES_PER_MONTH = 4;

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
  return callsThisMonth(calls, today) < MANUAL_REFRESHES_PER_MONTH;
}

/** Whether the nightly step should ask for a value: on, addressed, none yet this month, budget left. */
export function needsMonthlyRefresh(
  s: { auto: boolean; address: string; calls: readonly string[]; lastOkMonth: string | null },
  today: string,
): boolean {
  return (
    s.auto &&
    s.address.trim().length > 0 &&
    s.lastOkMonth !== today.slice(0, 7) &&
    refreshAllowed(s.calls, today)
  );
}
