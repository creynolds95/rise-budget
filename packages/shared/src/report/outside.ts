import { z } from 'zod';

/**
 * Outside data for the monthly report (SPEC §12.6): national figures from FRED (saving rate,
 * mortgage rate, consumer prices, state home prices) and the owner's ZIP area from the Census.
 * Pure parsing and arithmetic only: the fetching lives in the API. Percentages are integer
 * basis points and money is integer cents, like everywhere else.
 *
 * Dates are kept as ISO strings so a stored report always says which reading it used; the
 * prompt turns them into "October 2026" style labels.
 */

/** A rate read as a level: the personal saving rate, the 30-year mortgage rate. */
export const OutsideRate = z.object({
  /** ISO date of the latest reading on or before the report month's end. */
  asOf: z.string(),
  bp: z.int(),
  /** The reading before it (last month, last week); null when the series has none. */
  prevBp: z.int().nullable(),
  /** The reading a year earlier; null when the series is too short. */
  yearAgoBp: z.int().nullable(),
});
export type OutsideRate = z.infer<typeof OutsideRate>;

/** A price index read as change: percent against a year ago, and against the previous reading. */
export const OutsidePrice = z.object({
  label: z.string(),
  asOf: z.string(),
  yoyBp: z.int().nullable(),
  momBp: z.int().nullable(),
});
export type OutsidePrice = z.infer<typeof OutsidePrice>;

/** What the Census says about the owner's ZIP area (ACS 5-year estimates). */
export const OutsideArea = z.object({
  /** Survey year, e.g. 2024. */
  year: z.int(),
  medianHouseholdIncomeCents: z.int(),
  medianFamilyIncomeCents: z.int().nullable(),
  /** Families with own children under 18, as basis points of all households. */
  kidsShareBp: z.int().nullable(),
  medianHomeValueCents: z.int().nullable(),
  medianRentCents: z.int().nullable(),
});
export type OutsideArea = z.infer<typeof OutsideArea>;

/**
 * One Consumer Expenditure Survey peer group (BLS, annual means per consumer unit), as monthly
 * averages in cents. Null where the survey has no figure for the group.
 */
export const OutsidePeerGroup = z.object({
  /** Plain name: "Married couple with children, oldest child 6 to 17". */
  name: z.string(),
  kind: z.enum(['household', 'income']),
  /** Survey year of the figures. */
  year: z.int(),
  totalCents: z.int().nullable(),
  housingCents: z.int().nullable(),
  groceriesCents: z.int().nullable(),
  diningOutCents: z.int().nullable(),
  transportationCents: z.int().nullable(),
});
export type OutsidePeerGroup = z.infer<typeof OutsidePeerGroup>;

/** Where one outside source stands: used, or tried and missing. */
export const ReportSource = z.object({
  name: z.string(),
  ok: z.boolean(),
  /** ISO date of the newest reading it gave; null when missing or undated. */
  asOf: z.string().nullable().default(null),
});
export type ReportSource = z.infer<typeof ReportSource>;

export const ReportOutside = z.object({
  savingsRate: OutsideRate.nullable().default(null),
  mortgage30: OutsideRate.nullable().default(null),
  prices: z.array(OutsidePrice).default([]),
  /** BLS regional price change (the owner's Census region); empty with no ZIP, key or answer. */
  regionalPrices: z.array(OutsidePrice).default([]),
  /** State home price index, change only; null with no ZIP or no answer. */
  homePrices: OutsidePrice.nullable().default(null),
  area: OutsideArea.nullable().default(null),
  /** Spending of comparable household types and income bands; the model picks the fair one. */
  peers: z.array(OutsidePeerGroup).default([]),
});
export type ReportOutside = z.infer<typeof ReportOutside>;

// ── FRED ────────────────────────────────────────────────────────────────────

export interface FredPoint {
  /** ISO date. */
  date: string;
  /** Hundredths of the series' unit, rounded: 3.8 → 380. */
  hundredths: number;
  /** The raw reading, for index ratios. */
  value: number;
}

/** FRED's observations answer, oldest first. Missing readings (".") and junk are skipped. */
export function parseFred(json: unknown): FredPoint[] {
  const rows = (json as { observations?: unknown } | null)?.observations;
  if (!Array.isArray(rows)) return [];
  const out: FredPoint[] = [];
  for (const r of rows as { date?: unknown; value?: unknown }[]) {
    if (typeof r.date !== 'string' || typeof r.value !== 'string') continue;
    const v = Number(r.value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || r.value.trim() === '.' || !Number.isFinite(v))
      continue;
    out.push({ date: r.date, hundredths: Math.round(v * 100), value: v });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

const DAY_MS = 86_400_000;
const ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

/** The reading closest to a year before `date`, if one lies within `slackDays` of it. */
function yearAgoPoint(
  points: readonly FredPoint[],
  date: string,
  slackDays: number,
): FredPoint | null {
  const y = Number(date.slice(0, 4)) - 1;
  const target = ms(`${y}${date.slice(4)}`);
  let best: FredPoint | null = null;
  let bestGap = Infinity;
  for (const p of points) {
    const gap = Math.abs(ms(p.date) - target);
    if (gap < bestGap) {
      best = p;
      bestGap = gap;
    }
  }
  return best && bestGap <= slackDays * DAY_MS ? best : null;
}

/** Readings on or before `end` (ISO), so a past month's report never sees later data. */
function upTo(points: readonly FredPoint[], end: string): FredPoint[] {
  return points.filter((p) => p.date <= end);
}

/** A rate's latest reading on or before `end`, with the one before it and a year ago. */
export function rateOf(
  all: readonly FredPoint[],
  end: string,
  slackDays: number,
): OutsideRate | null {
  const pts = upTo(all, end);
  const last = pts[pts.length - 1];
  if (!last) return null;
  const prev = pts[pts.length - 2];
  const ago = yearAgoPoint(pts, last.date, slackDays);
  return {
    asOf: last.date,
    bp: last.hundredths,
    prevBp: prev ? prev.hundredths : null,
    yearAgoBp: ago ? ago.hundredths : null,
  };
}

const ratioBp = (now: number, then: number): number | null =>
  then > 0 ? Math.round((now / then - 1) * 10_000) : null;

/** A price index's change against a year ago and the previous reading, in basis points. */
export function priceOf(
  label: string,
  all: readonly FredPoint[],
  end: string,
  slackDays: number,
): OutsidePrice | null {
  const pts = upTo(all, end);
  const last = pts[pts.length - 1];
  if (!last) return null;
  const prev = pts[pts.length - 2];
  const ago = yearAgoPoint(pts, last.date, slackDays);
  return {
    label,
    asOf: last.date,
    yoyBp: ago ? ratioBp(last.value, ago.value) : null,
    momBp: prev ? ratioBp(last.value, prev.value) : null,
  };
}

/** The FRED series the report reads: ids stay out of the prompt, labels go in. */
export const FRED_SERIES = {
  savingsRate: 'PSAVERT',
  mortgage30: 'MORTGAGE30US',
  prices: [
    // BLS ids are the CUUR series; FRED hosts the same indexes under its own ids, and the
    // not-seasonally-adjusted all-items and energy ones are CPIAUCNS and CPIENGNS (the BLS ids
    // for those two do not exist on FRED).
    { id: 'CUUR0000SA0', fredId: 'CPIAUCNS', label: 'All consumer prices' },
    { id: 'CUUR0000SAF11', fredId: 'CUUR0000SAF11', label: 'Groceries (food at home)' },
    { id: 'CUUR0000SEFV', fredId: 'CUUR0000SEFV', label: 'Dining out (food away from home)' },
    { id: 'CUUR0000SAH1', fredId: 'CUUR0000SAH1', label: 'Shelter (rent and housing costs)' },
    { id: 'CUUR0000SA0E', fredId: 'CPIENGNS', label: 'Energy' },
  ],
} as const;

/** FHFA's all-transactions house price index for a state, e.g. "TXSTHPI"; null for a bad code. */
export function homePriceSeries(state: string): string | null {
  const s = state.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(s) ? `${s}STHPI` : null;
}

// ── BLS ─────────────────────────────────────────────────────────────────────

/** BLS API v2 answer for several series: points per series id, oldest first. Junk is skipped. */
export function parseBls(json: unknown): Map<string, FredPoint[]> {
  const out = new Map<string, FredPoint[]>();
  const series = (json as { Results?: { series?: unknown } } | null)?.Results?.series;
  if (!Array.isArray(series)) return out;
  for (const s of series as { seriesID?: unknown; data?: unknown }[]) {
    if (typeof s.seriesID !== 'string' || !Array.isArray(s.data)) continue;
    const pts: FredPoint[] = [];
    for (const r of s.data as { year?: unknown; period?: unknown; value?: unknown }[]) {
      const m = typeof r.period === 'string' ? /^M(0[1-9]|1[0-2])$/.exec(r.period) : null;
      const v = Number(r.value);
      if (!m || typeof r.year !== 'string' || !/^\d{4}$/.test(r.year) || !Number.isFinite(v))
        continue;
      pts.push({ date: `${r.year}-${m[1]}-01`, hundredths: Math.round(v * 100), value: v });
    }
    out.set(
      s.seriesID,
      pts.sort((a, b) => a.date.localeCompare(b.date)),
    );
  }
  return out;
}

/** Census regions as BLS numbers its regional CPI areas (0100 Northeast ... 0400 West). */
const BLS_REGIONS = [
  { code: '01', label: 'Northeast', states: 'CT ME MA NH RI VT NJ NY PA' },
  { code: '02', label: 'Midwest', states: 'IL IN MI OH WI IA KS MN MO NE ND SD' },
  {
    code: '03',
    label: 'South',
    states: 'DE DC FL GA MD NC SC VA WV AL KY MS TN AR LA OK TX',
  },
  { code: '04', label: 'West', states: 'AZ CO ID MT NV NM UT WY AK CA HI OR WA' },
] as const;

/** The owner's CPI region and its series ids; null for an unknown state. */
export function blsRegionOf(
  state: string,
): { label: string; series: { id: string; label: string }[] } | null {
  const st = state.trim().toUpperCase();
  const r = BLS_REGIONS.find((x) => x.states.split(' ').includes(st));
  if (!r) return null;
  return {
    label: r.label,
    series: [
      { id: `CUUR${r.code}00SA0`, label: `${r.label} region: all consumer prices` },
      { id: `CUUR${r.code}00SAF11`, label: `${r.label} region: groceries (food at home)` },
      { id: `CUUR${r.code}00SAH1`, label: `${r.label} region: shelter` },
    ],
  };
}

// ── Census ──────────────────────────────────────────────────────────────────

/** ACS 5-year variables for a ZIP code tabulation area. */
export const CENSUS_VARS = [
  'B19013_001E', // median household income
  'B19113_001E', // median family income
  'B11001_001E', // households
  'B11003_003E', // married-couple families with own children under 18
  'B11003_010E', // single-father families with own children under 18
  'B11003_016E', // single-mother families with own children under 18
  'B25077_001E', // median home value
  'B25064_001E', // median gross rent
] as const;

/** Census marks "no estimate" with large negative sentinels; anything below zero is missing. */
const censusNum = (v: unknown): number | null => {
  const n = typeof v === 'string' || typeof v === 'number' ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** The ACS answer (a header row and one data row) as the ZIP area's figures, in cents. */
export function parseCensus(json: unknown, year: number): OutsideArea | null {
  if (!Array.isArray(json) || json.length < 2) return null;
  const head = json[0] as unknown;
  const row = json[1] as unknown;
  if (!Array.isArray(head) || !Array.isArray(row)) return null;
  const at = (name: string): number | null => {
    const i = head.indexOf(name);
    return i < 0 ? null : censusNum(row[i]);
  };
  const income = at('B19013_001E');
  if (income === null || income === 0) return null;
  const cents = (n: number | null) => (n === null ? null : Math.round(n) * 100);
  const households = at('B11001_001E');
  const kids = ['B11003_003E', 'B11003_010E', 'B11003_016E'].map(at);
  const kidsShareBp =
    households && households > 0 && kids.every((k) => k !== null)
      ? Math.round(((kids as number[]).reduce((a, b) => a + b, 0) * 10_000) / households)
      : null;
  return {
    year,
    medianHouseholdIncomeCents: Math.round(income) * 100,
    medianFamilyIncomeCents: cents(at('B19113_001E')),
    kidsShareBp,
    medianHomeValueCents: cents(at('B25077_001E')),
    medianRentCents: cents(at('B25064_001E')),
  };
}

// ── Consumer Expenditure Survey peers (via FRED) ────────────────────────────

/**
 * The BLS Consumer Expenditure Survey's annual means, as FRED hosts them: CXU + item + LB +
 * a two-digit table + a two-digit column + M. Item names and the groups below were checked
 * against FRED's own series titles (the all-households housing mean, 26,266 dollars for 2024,
 * matches the static benchmark table). A series that does not answer is simply left out.
 */
export const CE_ITEMS = {
  total: 'TOTALEXP',
  housing: 'HOUSING',
  groceries: 'FOODHOME',
  diningOut: 'FOODAWAY',
  transportation: 'TRANS',
} as const;
export type CeItem = keyof typeof CE_ITEMS;

export const ceSeriesId = (item: CeItem, code: string): string => `CXU${CE_ITEMS[item]}LB${code}M`;

export interface PeerGroupDef {
  /** Table and column digits, e.g. "0606". */
  code: string;
  name: string;
  kind: 'household' | 'income';
}

/** Household types for families with children, and without. */
export const CE_HOUSEHOLD_GROUPS = {
  withKids: [
    { code: '0606', name: 'Married couple with children, oldest child 6 to 17', kind: 'household' },
    { code: '0609', name: 'One parent with a child under 18', kind: 'household' },
  ],
  withoutKids: [
    { code: '0602', name: 'Married couple households', kind: 'household' },
    { code: '0610', name: 'Single person and other households', kind: 'household' },
  ],
} as const satisfies Record<string, readonly PeerGroupDef[]>;

/** Income-before-tax quintiles, lowest to highest (columns 02 to 06 of table 01). */
export const CE_QUINTILES: readonly PeerGroupDef[] = [
  { code: '0102', name: 'Lowest fifth of households by income', kind: 'income' },
  { code: '0103', name: 'Second-lowest fifth of households by income', kind: 'income' },
  { code: '0104', name: 'Middle fifth of households by income', kind: 'income' },
  { code: '0105', name: 'Second-highest fifth of households by income', kind: 'income' },
  { code: '0106', name: 'Highest fifth of households by income', kind: 'income' },
];

/**
 * The income quintile whose average total spending is closest to the household's own annual
 * spending: a fair stand-in for "households like this one" without ever sending income out.
 */
export function nearestQuintile(
  totalsByCode: ReadonlyMap<string, number>,
  annualSpendCents: number,
): PeerGroupDef | null {
  let best: PeerGroupDef | null = null;
  let gap = Infinity;
  for (const q of CE_QUINTILES) {
    const t = totalsByCode.get(q.code);
    if (t === undefined) continue;
    const g = Math.abs(t * 100 - annualSpendCents);
    if (g < gap) {
      best = q;
      gap = g;
    }
  }
  return best;
}

/** The latest annual mean (whole dollars) and its year, or null. */
export function latestAnnual(
  points: readonly FredPoint[],
): { dollars: number; year: number } | null {
  const last = points[points.length - 1];
  return last ? { dollars: Math.round(last.value), year: Number(last.date.slice(0, 4)) } : null;
}

/** Annual dollars to monthly cents, rounded. */
export const monthlyCentsOf = (annualDollars: number): number =>
  Math.round((annualDollars * 100) / 12);
