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
  s: PropertyAddress & { auto: boolean; calls: readonly string[] },
  today: string,
): boolean {
  return (
    s.auto &&
    formatPropertyAddress(s) !== null &&
    isScheduledDay(today) &&
    !s.calls.includes(today) &&
    refreshAllowed(s.calls, today)
  );
}

export interface PropertyAddress {
  /** Street line. Kept under the original `address` setting so older saves still work. */
  address: string;
  city: string;
  state: string;
  zip: string;
}

/** "Street, City, ST 12345", or null until all four parts are filled in. */
export function formatPropertyAddress(a: PropertyAddress): string | null {
  const street = a.address.trim();
  const city = a.city.trim();
  const state = a.state.trim().toUpperCase();
  const zip = a.zip.trim();
  if (!street || !city || !/^[A-Z]{2}$/.test(state) || !/^\d{5}$/.test(zip)) return null;
  return `${street}, ${city}, ${state} ${zip}`;
}
