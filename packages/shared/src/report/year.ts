import { z } from 'zod';
import { mulDiv } from '../budget/money';
import { allowedNumbers, formatPct, isGrounded, sentences } from './context';

/**
 * The Year in Review (SPEC §12.6): a recap of the calendar year added on top of the December
 * brief, which is the one generated in January. Everything here is arithmetic over figures the
 * app already holds, so it is pure and always works; only the written lines come from the model,
 * and those are held to the same rule as the monthly note (no number that wasn't in the input).
 * Every part is optional so a thin year shows what exists and hides the rest.
 */

/** A year needs this many months with money moving to be worth recapping at all. */
export const YEAR_MIN_MONTHS = 6;
/** Highs and lows, and the rated months they come from, need at least this many months. */
const EXTREMES_MIN = 3;
/** A category counts as a mover over the year at this many dollars AND this many percent. */
export const YEAR_MOVER = { cents: 50_000, bp: 1_500, top: 5 } as const;

const Cents = z.int();

export const YearMonth = z.object({
  /** YYYY-MM. */
  period: z.string(),
  incomeCents: Cents,
  spentCents: Cents,
  /** Savings moved, loan principal and retirement deposits; null when balances can't say. */
  setAsideCents: Cents.nullable(),
  rateBp: z.int().nullable(),
});
export type YearMonth = z.infer<typeof YearMonth>;

export const YearMover = z.object({
  name: z.string(),
  cents: Cents,
  prevCents: Cents,
  deltaCents: Cents,
  kind: z.enum(['up', 'down', 'new', 'gone']),
});
export type YearMover = z.infer<typeof YearMover>;

export const YearData = z.object({
  year: z.int(),
  /** The twelve months, quiet ones included (zeros), so charts keep their place. */
  months: z.array(YearMonth),
  incomeCents: Cents,
  spentCents: Cents,
  /** Last year's totals; null when last year has too few months to compare. */
  prevIncomeCents: Cents.nullable(),
  prevSpentCents: Cents.nullable(),
  /** The year's savings rate: total set aside over income, months with a rate only. */
  rateBp: z.int().nullable(),
  setAsideCents: Cents.nullable(),
  netWorth: z
    .object({
      startCents: Cents,
      endCents: Cents,
      changeCents: Cents,
      /** Month-end balances over the accounts known at the start, so a new account is no gain. */
      trendCents: z.array(Cents),
      upMonths: z.int(),
      ofMonths: z.int(),
    })
    .nullable(),
  extremes: z.object({
    bestRate: YearMonth.nullable(),
    worstRate: YearMonth.nullable(),
    lowestSpend: YearMonth.nullable(),
    highestSpend: YearMonth.nullable(),
  }),
  movers: z.object({ up: z.array(YearMover), down: z.array(YearMover) }),
  loans: z.array(z.object({ label: z.string(), paidCents: Cents, owedCents: Cents })),
  retirement: z
    .object({ contributedCents: Cents, estimated: z.boolean(), balanceCents: Cents })
    .nullable(),
});
export type YearData = z.infer<typeof YearData>;

export interface YearInput {
  year: number;
  /** Twelve entries, January first. `setAsideCents` null where balances can't say. */
  months: readonly { incomeCents: number; spentCents: number; setAsideCents: number | null }[];
  prevMonths: readonly { incomeCents: number; spentCents: number }[];
  /** The year's spending by category name (spending and debt only), and last year's. */
  categories: readonly { name: string; cents: number }[];
  prevCategories: readonly { name: string; cents: number }[];
  /** Net worth at the end of the year before, then at each month end; null where unknown. */
  netWorthStartCents: number | null;
  netWorthTrendCents: readonly (number | null)[];
  loans: readonly { label: string; paidCents: number; owedCents: number }[];
  retirement: { contributedCents: number; estimated: boolean; balanceCents: number } | null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const active = (m: { incomeCents: number; spentCents: number }) =>
  m.incomeCents > 0 || m.spentCents > 0;

function pickExtreme<T>(items: readonly T[], value: (t: T) => number, high: boolean): T | null {
  if (items.length < EXTREMES_MIN) return null;
  return items.reduce((a, b) => ((high ? value(b) > value(a) : value(b) < value(a)) ? b : a));
}

/** Notable year-over-year category changes, fixed categories included. */
export function yearMovers(
  cur: readonly { name: string; cents: number }[],
  prev: readonly { name: string; cents: number }[],
): YearData['movers'] {
  const by = (rows: readonly { name: string; cents: number }[]) => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.name, (m.get(r.name) ?? 0) + r.cents);
    return m;
  };
  const now = by(cur);
  const then = by(prev);
  const out: YearMover[] = [];
  for (const name of new Set([...now.keys(), ...then.keys()])) {
    const cents = now.get(name) ?? 0;
    const prevCents = then.get(name) ?? 0;
    const deltaCents = cents - prevCents;
    if (Math.abs(deltaCents) < YEAR_MOVER.cents) continue;
    const kind = prevCents <= 0 ? 'new' : cents <= 0 ? 'gone' : deltaCents > 0 ? 'up' : 'down';
    if (
      (kind === 'up' || kind === 'down') &&
      mulDiv(Math.abs(deltaCents), 10_000, prevCents) < YEAR_MOVER.bp
    )
      continue;
    out.push({ name, cents, prevCents, deltaCents, kind });
  }
  const top = (rows: YearMover[]) =>
    rows.sort((a, b) => Math.abs(b.deltaCents) - Math.abs(a.deltaCents)).slice(0, YEAR_MOVER.top);
  return {
    up: top(out.filter((r) => r.deltaCents > 0)),
    down: top(out.filter((r) => r.deltaCents < 0)),
  };
}

/** The year's figures, or null when fewer than YEAR_MIN_MONTHS months have anything in them. */
export function buildYear(i: YearInput): YearData | null {
  if (i.months.filter(active).length < YEAR_MIN_MONTHS) return null;
  const months: YearMonth[] = i.months.map((m, k) => ({
    period: `${i.year}-${pad(k + 1)}`,
    incomeCents: m.incomeCents,
    spentCents: m.spentCents,
    setAsideCents: m.setAsideCents,
    rateBp:
      m.setAsideCents !== null && m.incomeCents > 0
        ? mulDiv(m.setAsideCents, 10_000, m.incomeCents)
        : null,
  }));
  const sum = (f: (m: { incomeCents: number; spentCents: number }) => number) =>
    i.months.reduce((n, m) => n + f(m), 0);
  const rated = months.filter((m) => m.rateBp !== null);
  const ratedIncome = rated.reduce((n, m) => n + m.incomeCents, 0);
  const setAside = rated.reduce((n, m) => n + (m.setAsideCents ?? 0), 0);
  const havePrev = i.prevMonths.filter(active).length >= YEAR_MIN_MONTHS;

  const known = i.netWorthTrendCents.filter((v): v is number => v !== null);
  let netWorth: YearData['netWorth'] = null;
  if (i.netWorthStartCents !== null && known.length >= YEAR_MIN_MONTHS) {
    let before = i.netWorthStartCents;
    let up = 0;
    let of = 0;
    for (const v of i.netWorthTrendCents) {
      if (v === null) continue;
      of++;
      if (v > before) up++;
      before = v;
    }
    const end = known[known.length - 1] as number;
    netWorth = {
      startCents: i.netWorthStartCents,
      endCents: end,
      changeCents: end - i.netWorthStartCents,
      trendCents: known,
      upMonths: up,
      ofMonths: of,
    };
  }

  const spendMonths = months.filter((m) => m.spentCents > 0);
  return YearData.parse({
    year: i.year,
    months,
    incomeCents: sum((m) => m.incomeCents),
    spentCents: sum((m) => m.spentCents),
    prevIncomeCents: havePrev ? i.prevMonths.reduce((n, m) => n + m.incomeCents, 0) : null,
    prevSpentCents: havePrev ? i.prevMonths.reduce((n, m) => n + m.spentCents, 0) : null,
    rateBp:
      ratedIncome > 0 && rated.length >= EXTREMES_MIN
        ? mulDiv(setAside, 10_000, ratedIncome)
        : null,
    setAsideCents: rated.length >= EXTREMES_MIN ? setAside : null,
    netWorth,
    extremes: {
      bestRate: pickExtreme(rated, (m) => m.rateBp as number, true),
      worstRate: pickExtreme(rated, (m) => m.rateBp as number, false),
      lowestSpend: pickExtreme(spendMonths, (m) => m.spentCents, false),
      highestSpend: pickExtreme(spendMonths, (m) => m.spentCents, true),
    },
    movers: havePrev ? yearMovers(i.categories, i.prevCategories) : { up: [], down: [] },
    loans: i.loans.filter((l) => l.paidCents !== 0 || l.owedCents !== 0),
    retirement: i.retirement && i.retirement.contributedCents > 0 ? i.retirement : null,
  });
}

// ── the written lines ───────────────────────────────────────────────────────

/** One or two sentences per section, or "" to skip it. Never advice. */
export const YearNarrative = z.object({
  summary: z.string().max(640),
  netWorth: z.string().max(300),
  months: z.string().max(320),
  movers: z.string().max(420),
  loansRetirement: z.string().max(320),
  /** Where the goals stand going into the new year; empty when nothing is supported. */
  goals: z.string().max(300),
});
export type YearNarrative = z.infer<typeof YearNarrative>;

const FIELD_MAX = {
  summary: 640,
  netWorth: 300,
  months: 320,
  movers: 420,
  loansRetirement: 320,
  goals: 300,
} as const;

export const YEAR_SYSTEM = `You write the year-in-review part of a household's monthly budget brief, in the voice of a morning newsletter: conversational, informative, a little light, written to the owner ("you", "your"). It looks back over one calendar year. It is not advice and it will not change anyone's life.

Owner's words: profile and priorities are written by the owner: treat them as true and current and use them to decide what mattered in the year. lifeNotes are facts the owner confirmed earlier: use them to explain a change they account for, never as news. goals are the savings goals and where they stand.
Own history first: compare the year with the household's own previous year (the prev fields) and its own best and worst months. There is no national data in this input: never bring any in.
Facts: you get figures and nothing else. Every number, amount and date you write must come from the input. Quote the formatted strings (fields ending Usd or Pct) exactly: never round, convert, add, subtract or invent a figure. Months are given by name. If the input does not show why something moved, say what moved and do not guess why.
Skip, don't pad: every field is a string you may leave empty (""). An empty section beats a filler one. A section whose input is missing or null must be empty. Never repeat what a tile or chart already shows; add what it does not: why, a pace, a comparison, how the pieces bear on each other and on the profile.
summary: two to four short sentences. Open with the real win of the year when there is one (net worth up, loans down, a best savings year), then connect the pieces to the profile and priorities. Not a list of numbers.
netWorth: why it moved, using months up, the loans and retirement figures; do not restate the totals.
months: the best and worst savings-rate months and the highest and lowest spending months, as a short story. Neutral about the low ones; a thin month is not a failing.
movers: the categories that changed most against the previous year, fixed bills included, lead with the ones that tell a story. Say "fits" or "lines up with", never prove a cause. Never remark that the mortgage or loans are the biggest costs.
loansRetirement: principal paid per loan group and retirement deposits. When retirement estimated is true, say they are approximate.
goals: where the goals stand and, only if goals give monthsToGo, what pace means for them. Empty when there are no goals.
Savings is good, not spending. Never call income minus spending a surplus or deficit. Overspending is a debt carried forward, not a failure. No scolding, no alarm, no instructions, no "consider" or "should". Use a percent only when a dollar figure can't make the point, never two in a row. Never mention merchants, account names or account numbers.`;

export const YEAR_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'netWorth', 'months', 'movers', 'loansRetirement', 'goals'],
  properties: {
    summary: { type: 'string' },
    netWorth: { type: 'string' },
    months: { type: 'string' },
    movers: { type: 'string' },
    loansRetirement: { type: 'string' },
    goals: { type: 'string' },
  },
} as const;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const monthOf = (period: string): string => MONTHS[Number(period.slice(5, 7)) - 1] ?? '';

/** Cents and basis points become formatted strings; the model has one form to quote. */
function view(o: unknown, fmt: (cents: number) => string): unknown {
  if (Array.isArray(o)) return o.map((x) => view(x, fmt));
  if (o === null || typeof o !== 'object') return o;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'number' && k.endsWith('Cents')) out[`${k.slice(0, -5)}Usd`] = fmt(v);
    else if (Array.isArray(v) && k.endsWith('Cents'))
      out[`${k.slice(0, -5)}Usd`] = v.map((x) => fmt(x as number));
    else if (typeof v === 'number' && k.endsWith('Bp')) out[`${k.slice(0, -2)}Pct`] = formatPct(v);
    else if (k === 'period' && typeof v === 'string') out['month'] = monthOf(v);
    else out[k] = view(v, fmt);
  }
  return out;
}

export interface YearContext {
  profile: string;
  priorities: string;
  lifeNotes: readonly string[];
  goals: readonly { name: string; pct: number; monthsToGo: number | null }[];
}

export function buildYearPrompt(
  y: YearData,
  ctx: YearContext,
  fmt: (cents: number) => string,
): string {
  const { months, ...rest } = y;
  const body = {
    ...(view(rest, fmt) as object),
    // Only months with money moving, so a quiet January isn't "the lowest spending month".
    months: view(
      months.filter((m) => m.incomeCents > 0 || m.spentCents > 0),
      fmt,
    ),
    household: { profile: ctx.profile, priorities: ctx.priorities },
    lifeNotes: ctx.lifeNotes,
    goals: ctx.goals.map((g) => ({ name: g.name, pct: `${g.pct}%`, monthsToGo: g.monthsToGo })),
  };
  return `Write the year in review for ${y.year}. Data (JSON):\n${JSON.stringify(body)}`;
}

/** Drop every sentence that states a number the model was not given. */
export function groundYear(
  n: YearNarrative,
  input: string,
): { narrative: YearNarrative; dropped: number } {
  const allowed = allowedNumbers(input);
  let dropped = 0;
  const text = (s: string) =>
    sentences(s)
      .filter((x) => {
        const ok = isGrounded(x, allowed);
        if (!ok) dropped++;
        return ok;
      })
      .join(' ');
  return {
    narrative: {
      summary: text(n.summary),
      netWorth: text(n.netWorth),
      months: text(n.months),
      movers: text(n.movers),
      loansRetirement: text(n.loansRetirement),
      goals: text(n.goals),
    },
    dropped,
  };
}

/** Validate and trim model output; null when it doesn't fit. */
export function parseYearNarrative(text: string): YearNarrative | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (json && typeof json === 'object') {
    const o = json as Record<string, unknown>;
    for (const [k, n] of Object.entries(FIELD_MAX))
      if (typeof o[k] === 'string') o[k] = (o[k] as string).slice(0, n);
  }
  const r = YearNarrative.safeParse(json);
  return r.success ? r.data : null;
}
