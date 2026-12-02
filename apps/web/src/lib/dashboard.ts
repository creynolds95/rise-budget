import { DASHBOARD_TILES, type DashboardTile, type RecurringSeries } from '@rise/shared/schemas';
import { daysBetween } from './dates';

export const TILE_LABELS: Record<DashboardTile, string> = {
  review: 'Review transactions',
  surplus: 'Surplus',
  budget: 'Budget',
  overBudget: 'Over budget',
  spending: 'Spending trend',
  whereItWent: 'Where it went',
  transactions: 'Transactions',
  netWorth: 'Net worth',
  comingUp: 'Recurring transactions',
  investments: 'Investments',
  savings: 'Savings goals',
  retirement: 'Retirement',
  debt: 'Debt payoff',
  mortgageSchedule: 'Mortgage payoff schedule',
  mortgageYear: 'Mortgage this year',
  accounts: 'Accounts',
};

/** What the Dashboard shows until the user customizes it. */
export const DEFAULT_TILES: readonly DashboardTile[] = [
  'review',
  'surplus',
  'budget',
  'overBudget',
  'spending',
  'whereItWent',
  'transactions',
  'netWorth',
  'comingUp',
];

/** Every tile in display order: the shown ones as saved, then the hidden ones. */
export function tileOrder(saved: readonly DashboardTile[] | null): {
  all: DashboardTile[];
  shown: Set<DashboardTile>;
} {
  const shown = saved ?? DEFAULT_TILES;
  return {
    all: [...shown, ...DASHBOARD_TILES.filter((t) => !shown.includes(t))],
    shown: new Set(shown),
  };
}

/** Phone Dashboard: the full-width blocks, in their stock order. */
export const TOP_TILES: readonly DashboardTile[] = [
  'surplus',
  'review',
  'budget',
  'overBudget',
  'accounts',
];
/** Phone Dashboard: the tabs of the health panel, in their stock order. */
export const PANEL_TILES: readonly DashboardTile[] = [
  'spending',
  'savings',
  'mortgageYear',
  'retirement',
  'debt',
];
/** Most tabs the panel shows at once; the rest stay in Customize. */
export const PANEL_CAP = 4;
/** The tabs shown until the owner picks their own. */
const PANEL_DEFAULT: readonly DashboardTile[] = PANEL_TILES.slice(0, PANEL_CAP);
/** Everything else lives on the desktop list only. */
export const MORE_TILES: readonly DashboardTile[] = DASHBOARD_TILES.filter(
  (t) => !TOP_TILES.includes(t) && !PANEL_TILES.includes(t),
);

export type DashboardSection = 'top' | 'panel' | 'more';
export const SECTION_TILES: Record<DashboardSection, readonly DashboardTile[]> = {
  top: TOP_TILES,
  panel: PANEL_TILES,
  more: MORE_TILES,
};
export const PANEL_LABELS: Partial<Record<DashboardTile, string>> = {
  spending: 'Spending trend',
  savings: 'Savings goals',
  mortgageYear: 'Mortgage',
  retirement: 'Retirement',
  debt: 'Debt payoff',
};

/** Until customized the phone shows every block and every tab. */
const PHONE_DEFAULT: readonly DashboardTile[] = [...TOP_TILES, ...PANEL_DEFAULT];

/**
 * The shown tiles, in order, as this device reads them. Never customized: the device's stock
 * set. On the phone the old "Mortgage payoff schedule" switch also counts as the Mortgage tab.
 */
export function effectiveShown(
  saved: readonly DashboardTile[] | null,
  phone: boolean,
): DashboardTile[] {
  if (saved == null) return [...(phone ? PHONE_DEFAULT : DEFAULT_TILES)];
  if (!phone || saved.includes('mortgageYear')) return [...saved];
  return saved.map((t) => (t === 'mortgageSchedule' ? 'mortgageYear' : t));
}

/** One section's rows: its shown tiles in saved order, then its hidden ones. */
export function sectionRows(
  saved: readonly DashboardTile[] | null,
  section: DashboardSection,
  phone: boolean,
): { all: DashboardTile[]; shown: Set<DashboardTile> } {
  const group = SECTION_TILES[section];
  const shown = effectiveShown(saved, phone).filter((t) => group.includes(t));
  return {
    all: [...shown, ...group.filter((t) => !shown.includes(t))],
    shown: new Set(shown),
  };
}

/**
 * The new saved list after changing one section. `order` is that section's rows top to bottom,
 * `on` which are shown. Other sections keep their tiles and places; the section's tiles take
 * the slots it already held (or sit where its first tile was, if the count changed).
 */
export function applySection(
  saved: readonly DashboardTile[] | null,
  section: DashboardSection,
  phone: boolean,
  order: readonly DashboardTile[],
  on: ReadonlySet<DashboardTile>,
): DashboardTile[] {
  const group = SECTION_TILES[section];
  // Saving from the phone for the first time must not drop the desktop's stock tiles.
  const base =
    saved == null && phone
      ? [...PHONE_DEFAULT, ...DEFAULT_TILES.filter((t) => !PHONE_DEFAULT.includes(t))]
      : effectiveShown(saved, phone);
  const next = order.filter((t) => on.has(t));
  // The phone's Mortgage row stands for both mortgage switches when turned off.
  const dropped = new Set<DashboardTile>(
    phone && section === 'panel' && !on.has('mortgageYear') ? ['mortgageSchedule'] : [],
  );
  const kept = base.filter((t) => !dropped.has(t));
  const slots = kept.flatMap((t, i) => (group.includes(t) ? [i] : []));
  const out = [...kept];
  if (slots.length === next.length) {
    slots.forEach((slot, k) => (out[slot] = next[k] as DashboardTile));
    return out;
  }
  const at = slots[0] ?? out.length;
  const rest = out.filter((t) => !group.includes(t));
  const before = out.slice(0, at).filter((t) => !group.includes(t)).length;
  rest.splice(before, 0, ...next);
  return rest;
}

/** How far ahead, in days, the Dashboard's "Coming up" looks, and how many bills it lists. */
export const COMING_UP_DAYS = 14;
export const COMING_UP_CAP = 3;

/**
 * The bills and paychecks due in the next `days` days, soonest first, at most `limit`. Ended
 * series and dates already past are left out: a past date has no proof of payment here, so it
 * is not listed as upcoming.
 *
 * A bill whose merchant is in `paidMerchants` is already out of the balance, so it is left out
 * until its next date.
 *
 * A recurring series stores money out as positive and money in as negative. `cents` is flipped
 * to the way it reads on screen: a bill is negative, a paycheck positive.
 */
export function upcomingBills(
  series: readonly Pick<
    RecurringSeries,
    'id' | 'status' | 'nextExpectedDate' | 'expectedAmountCents' | 'merchantNormalized'
  >[],
  today: string,
  days = COMING_UP_DAYS,
  limit = COMING_UP_CAP,
  /** Merchants whose next charge the bank balance already shows (Surplus's evidence). */
  paidMerchants: ReadonlySet<string> = new Set(),
): { id: string; date: string; cents: number }[] {
  return series
    .flatMap((s) =>
      s.status !== 'ended' &&
      !paidMerchants.has(s.merchantNormalized) &&
      s.nextExpectedDate &&
      s.expectedAmountCents !== 0 &&
      s.nextExpectedDate >= today &&
      daysBetween(today, s.nextExpectedDate) <= days
        ? [{ id: s.id, date: s.nextExpectedDate, cents: -s.expectedAmountCents }]
        : [],
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.cents - b.cents)
    .slice(0, limit);
}

/**
 * The merchants Surplus reads as already paid: its bank balance shows the money gone, though the
 * transaction hasn't reached Rise yet. Only bills count; a paycheck is never hidden this way.
 */
export function paidMerchants(
  schedules: readonly { merchant: string; kind: 'income' | 'expense'; inBalance?: boolean }[],
): Set<string> {
  return new Set(
    schedules.filter((r) => r.kind === 'expense' && r.inBalance).map((r) => r.merchant),
  );
}

/**
 * What a Coming up line is called: the owner's own rename of the merchant, else the budget
 * category it files under, else the tidied bank name.
 */
export function comingUpName(
  renamed: string | null | undefined,
  categoryName: string | undefined,
  bankName: string,
): string {
  return renamed?.trim() || categoryName?.trim() || bankName;
}

export interface VariableUpcoming {
  id: string;
  date: string;
  /** Negative: a bill, the way it reads on screen. */
  cents: number;
  merchantNormalized: string;
  merchantDisplay: string | null;
  categoryId: string | null;
}

/**
 * Variable bills (amount changes, date has a pattern) due when `within` says so. The amount is
 * the category's planned amount when that category holds only this one bill, since the owner
 * sets it when the bill arrives; otherwise the typical amount from past charges. A merchant
 * that still has a live fixed series is left to that series, never listed twice.
 */
export function variableUpcoming(
  variable: readonly {
    id: string;
    merchantNormalized: string;
    merchantDisplay?: string | null;
    categoryId: string | null;
    typicalAmountCents: number;
    nextExpectedDate: string;
  }[],
  series: readonly Pick<
    RecurringSeries,
    'merchantNormalized' | 'status' | 'categoryId' | 'expectedAmountCents'
  >[],
  plannedByCategory: ReadonlyMap<string, number>,
  within: (date: string) => boolean,
): VariableUpcoming[] {
  const live = new Set(series.filter((s) => s.status !== 'ended').map((s) => s.merchantNormalized));
  const shared = new Map<string, number>();
  for (const v of variable)
    if (v.categoryId) shared.set(v.categoryId, (shared.get(v.categoryId) ?? 0) + 1);
  for (const s of series)
    if (s.status !== 'ended' && s.expectedAmountCents > 0 && s.categoryId)
      shared.set(s.categoryId, (shared.get(s.categoryId) ?? 0) + 1);
  return variable
    .filter((v) => !live.has(v.merchantNormalized) && within(v.nextExpectedDate))
    .map((v) => {
      const planned =
        v.categoryId && shared.get(v.categoryId) === 1 ? plannedByCategory.get(v.categoryId) : 0;
      return {
        id: v.id,
        date: v.nextExpectedDate,
        cents: -(planned && planned > 0 ? planned : v.typicalAmountCents),
        merchantNormalized: v.merchantNormalized,
        merchantDisplay: v.merchantDisplay ?? null,
        categoryId: v.categoryId,
      };
    });
}
