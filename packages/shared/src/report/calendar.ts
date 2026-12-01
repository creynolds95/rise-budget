/**
 * Dated facts about the month ahead, for the Brief's calendar. Computed here so the model picks
 * from real dates (US federal holidays, tax deadlines, clock changes) instead of recalling
 * them. Pure: no I/O.
 */

export interface CalendarFact {
  /** "Dec 25": month abbreviation and day, as the page shows it. */
  date: string;
  what: string;
}

const ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Day of the month of the `n`th (1-based) given weekday (0 = Sunday); n = -1 for the last. */
function nthWeekday(year: number, month0: number, weekday: number, n: number): number {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month0, 1)).getUTCDay();
    return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
  }
  const last = new Date(Date.UTC(year, month0 + 1, 0));
  return last.getUTCDate() - ((last.getUTCDay() - weekday + 7) % 7);
}

type Rule = { month0: number; day: number | ((year: number) => number); what: string };

const MON = 1;
const THU = 4;
const SUN = 0;

const RULES: readonly Rule[] = [
  { month0: 0, day: 1, what: "New Year's Day" },
  {
    month0: 0,
    day: 15,
    what: 'Fourth-quarter estimated tax payment due (self-employment income only)',
  },
  { month0: 0, day: (y) => nthWeekday(y, 0, MON, 3), what: 'Martin Luther King Jr. Day' },
  { month0: 1, day: (y) => nthWeekday(y, 1, MON, 3), what: "Presidents' Day" },
  { month0: 2, day: (y) => nthWeekday(y, 2, SUN, 2), what: 'Clocks spring forward' },
  {
    month0: 3,
    day: 15,
    what: 'Federal tax filing deadline, and the last day to fund an IRA for the prior tax year',
  },
  { month0: 4, day: (y) => nthWeekday(y, 4, MON, -1), what: 'Memorial Day' },
  { month0: 5, day: 19, what: 'Juneteenth' },
  { month0: 6, day: 4, what: 'Independence Day' },
  { month0: 8, day: (y) => nthWeekday(y, 8, MON, 1), what: 'Labor Day' },
  { month0: 9, day: (y) => nthWeekday(y, 9, MON, 2), what: 'Columbus Day' },
  { month0: 10, day: 11, what: 'Veterans Day' },
  { month0: 10, day: (y) => nthWeekday(y, 10, SUN, 1), what: 'Clocks fall back' },
  { month0: 10, day: (y) => nthWeekday(y, 10, THU, 4), what: 'Thanksgiving' },
  { month0: 11, day: 25, what: 'Christmas Day' },
  {
    month0: 11,
    day: 31,
    what: 'Last day of the tax year: workplace retirement contributions and charitable gifts count for this year',
  },
];

/** The dated facts in a YYYY-MM month, in date order. */
export function calendarFacts(period: string): CalendarFact[] {
  const year = Number(period.slice(0, 4));
  const month0 = Number(period.slice(5, 7)) - 1;
  return RULES.filter((r) => r.month0 === month0)
    .map((r) => ({
      day: typeof r.day === 'number' ? r.day : r.day(year),
      what: r.what,
    }))
    .sort((a, b) => a.day - b.day)
    .map((r) => ({ date: `${ABBR[month0]} ${r.day}`, what: r.what }));
}
