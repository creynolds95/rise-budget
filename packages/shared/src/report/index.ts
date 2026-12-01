import { z } from 'zod';
import { mulDiv } from '../budget/money';
import { BENCHMARKS, BENCHMARK_GROUPS, BENCHMARK_LABEL, benchmarkGroupOf } from './benchmarks';
import type { BenchmarkGroup } from './benchmarks';
import {
  budgetPicture,
  householdFacts,
  ownHistory,
  ReportBudget,
  ReportProgress,
  ReportSavings,
  ReportSplit,
} from './plan';
import { SAVINGS_BENCHMARK } from './benchmarks';
import { YearData, YearNarrative } from './year';
import { ReportOutside, ReportSource, type OutsidePrice, type OutsideRate } from './outside';
import {
  REPORT_CONFIG,
  ReportGas,
  ReportWeather,
  ReportYoy,
  changeBp,
  formatPct,
  kindOf,
  spikeOf,
  type MoveKind,
} from './context';

export * from './benchmarks';
export * from './changelog';
export * from './csv';
export * from './context';
export * from './outside';
export * from './plan';
export * from './year';

/**
 * The monthly report (SPEC §12.6). Everything numeric is computed here and in SQL; the model
 * only writes the short narrative around it. Pure: no I/O.
 */

const Cents = z.int();

export const ReportCategory = z.object({
  name: z.string(),
  cents: Cents,
  prevCents: Cents,
  deltaCents: Cents,
  /** Same month a year earlier; null when there is no history then. */
  lastYearCents: Cents.nullable(),
  /** This month's plan for a variable category; null for fixed bills and others. */
  plannedCents: Cents.nullable().default(null),
  /** Spending in the last months ending with this one, oldest first, for the trend line. */
  trend: z.array(Cents).max(12).default([]),
});
export type ReportCategory = z.infer<typeof ReportCategory>;

export const ReportBenchmarkRow = z.object({
  label: z.string(),
  youCents: Cents,
  avgCents: Cents,
  /** Share of total spending, basis points (1/100 of a percent), integer in transit. */
  youShareBp: Cents,
  avgShareBp: Cents,
});
export type ReportBenchmarkRow = z.infer<typeof ReportBenchmarkRow>;

export const ReportBridge = z.object({
  /** Money recorded into investment accounts. */
  contributionsCents: Cents,
  /** What the investment accounts did beyond that. */
  marketCents: Cents,
  /** Loans paid down (credit cards are in `cashCents`). */
  debtPaydownCents: Cents,
  /** Savings accounts' balance change (the Apple savings movement and the like). */
  savingsCents: Cents.default(0),
  /** Checking and other cash, net of card balances: income less everything that left. */
  cashCents: Cents.default(0),
  /** Home value and any other asset account. */
  otherCents: Cents,
});
export type ReportBridge = z.infer<typeof ReportBridge>;

export const ReportGoal = z.object({
  name: z.string(),
  savedCents: Cents,
  targetCents: Cents,
  pct: z.int(),
  monthsToGo: z.int().nullable(),
});
export type ReportGoal = z.infer<typeof ReportGoal>;

export const ReportData = z.object({
  month: z.string(),
  /** The month isn't over: figures are to date. */
  partial: z.boolean(),
  prevMonth: z.string(),
  /** The previous month has far fewer transactions than this one: compare with care. */
  prevSparse: z.boolean(),
  cash: z.object({
    incomeCents: Cents,
    spentCents: Cents,
    netCents: Cents,
    prevIncomeCents: Cents,
    prevSpentCents: Cents,
    status: z.enum(['surplus', 'deficit', 'even']),
  }),
  /** Where `cash.spentCents` went: spending against debt payments, with the money set aside
   * (savings and retirement categories) counted apart and never as spending. */
  split: ReportSplit.default({
    spendingCents: 0,
    debtPaymentCents: 0,
    savingsCents: 0,
    retirementCents: 0,
  }),
  /** Variable categories against this month's plan; null with no plan to compare. */
  budget: ReportBudget.nullable().default(null),
  /** Savings rate and what feeds it; null when there is nothing to measure. */
  savings: ReportSavings.nullable().default(null),
  progress: ReportProgress.nullable().default(null),
  categories: z.array(ReportCategory),
  /** Notable changes against the previous month: enough dollars AND percent (REPORT_CONFIG),
   * fixed categories included, with new and vanished ones. */
  movers: z.object({ up: z.array(ReportCategory), down: z.array(ReportCategory) }),
  benchmarks: z.object({
    year: z.int(),
    rows: z.array(ReportBenchmarkRow),
  }),
  netWorth: z.object({
    startCents: Cents,
    endCents: Cents,
    changeCents: Cents,
    bridge: ReportBridge,
    /** False when no deposit into an investment account is recorded as a transaction: the
     * market figure then includes deposits, and the narrative must say so. */
    contributionsTracked: z.boolean(),
    /** Index returns for the month in basis points; null when the source didn't answer. */
    sp500Bp: z.int().nullable(),
    bondsBp: z.int().nullable(),
    /** Investment growth excluding contributions, as basis points of the starting balance. */
    investmentGrowthBp: z.int().nullable(),
    /** Net worth at the end of each of the last months, this one last. */
    trendCents: z.array(Cents).max(12).default([]),
  }),
  goals: z.array(ReportGoal),
  whatsNew: z.array(z.object({ date: z.string(), text: z.string() })),
  /** Notable changes against the same month last year; empty when none stand out. */
  yoy: z.array(ReportYoy).default([]),
  /** Monthly highs and lows for the owner's ZIP; null with no ZIP set or no answer. */
  weather: ReportWeather.nullable().default(null),
  /** Regional regular-gas price; null with no ZIP, no EIA key or no answer. */
  gas: ReportGas.nullable().default(null),
  /** National rates and prices (FRED) and the ZIP area's makeup (Census); null with no keys or answers. */
  outside: ReportOutside.nullable().default(null),
  /** Which outside sources were tried and which answered, for the page's sources line. */
  sources: z.array(ReportSource).default([]),
  /**
   * Set on the 3rd when late postings have moved the month's figures since this was written.
   * The report itself is never rewritten by it: the owner chooses to run it again.
   */
  drift: z
    .object({
      checkedAt: z.string(),
      spentCents: Cents,
      incomeCents: Cents,
    })
    .nullable()
    .default(null),
  /** Facts the owner confirmed about their life in earlier months. */
  lifeNotes: z.array(z.string()).default([]),
  /** The owner's own words about the household and its goals (Settings); empty when unset. */
  profile: z.string().default(''),
  priorities: z.string().default(''),
  /** What last month's report said at the top, so this one can say how it turned out. */
  lastMonthSaid: z.string().default(''),
  /** The calendar-year recap, only on the December report (the one written in January). */
  year: YearData.nullish(),
  /** The items last month's report flagged or asked about, for the follow-through line. */
  lastMonthFlags: z.array(z.string()).max(3).default([]),
});
export type ReportData = z.infer<typeof ReportData>;

/**
 * One or two sentences per section, or an empty string to skip it: the report only says what
 * it has something to say about. Never advice.
 */
export const ReportNarrative = z.object({
  /** One to three short sentences at the very top: what is worth knowing about the month. */
  summary: z.string().max(640),
  chips: z
    .array(z.object({ text: z.string().max(48), tone: z.enum(['good', 'note', 'watch']) }))
    .max(2),
  seasonal: z.string().max(260),
  movers: z.string().max(420),
  budget: z.string().max(300),
  yoy: z.string().max(300),
  benchmarks: z.string().max(300),
  netWorth: z.string().max(300),
  savings: z.string().max(420),
  goals: z.string().max(300),
  whatsNew: z.string().max(260),
  /** The exact name of the peer group (from outside.peerGroups) the comparisons used; empty when none. */
  peerGroup: z.string().max(120).default(''),
  /** What next month brings that the calendar or the data supports; empty when nothing does. */
  lookAhead: z.string().max(260).default(''),
  /** One short note per item this report flagged or asked about, kept for next month's follow-through. */
  flags: z.array(z.string().max(120)).max(3).default([]),
  /** How last month's flagged items turned out; empty when there were none or no figures show it. */
  followUp: z.string().max(260).default(''),
  /** A fact the owner may want kept for later months; empty when nothing unique showed up. */
  lifeNote: z.string().max(160),
  /** The year's written lines, only on the December report; written by a second call. */
  year: YearNarrative.nullish(),
});
export type ReportNarrative = z.infer<typeof ReportNarrative>;

export const MonthlyReport = z.object({
  month: z.string(),
  generatedAt: z.string().nullable(),
  model: z.string().nullable(),
  data: ReportData,
  narrative: ReportNarrative.nullable(),
});
export type MonthlyReport = z.infer<typeof MonthlyReport>;

// ── pure helpers ────────────────────────────────────────────────────────────

/** Surplus, deficit, or even (within $1) — the break-even status. */
export function cashStatus(netCents: number): 'surplus' | 'deficit' | 'even' {
  if (Math.abs(netCents) < 100) return 'even';
  return netCents > 0 ? 'surplus' : 'deficit';
}

export interface RawCategory {
  name: string;
  cents: number;
}

/**
 * Join this month, last month and last year's month by category name. Biggest first; beyond
 * `top`, the rest fold into one "Everything else" row so the chart stays readable.
 */
export function buildCategories(
  cur: readonly RawCategory[],
  prev: readonly RawCategory[],
  lastYear: readonly RawCategory[] | null,
  top = 10,
  extra: {
    /** This month's plan by category name, for variable categories only. */
    plans?: ReadonlyMap<string, number>;
    /** Spending by category name over the last months, oldest first. */
    trend?: ReadonlyMap<string, readonly number[]>;
  } = {},
): ReportCategory[] {
  const sum = (rows: readonly RawCategory[]) => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.name, (m.get(r.name) ?? 0) + r.cents);
    return m;
  };
  const c = sum(cur);
  const p = sum(prev);
  const y = lastYear ? sum(lastYear) : null;
  const names = new Set([...c.keys(), ...p.keys()]);
  const rows = [...names]
    .map((name) => {
      const cents = c.get(name) ?? 0;
      const prevCents = p.get(name) ?? 0;
      return {
        name,
        cents,
        prevCents,
        deltaCents: cents - prevCents,
        lastYearCents: y ? (y.get(name) ?? 0) : null,
        plannedCents: extra.plans?.get(name) ?? null,
        trend: [...(extra.trend?.get(name) ?? [])],
      };
    })
    .filter((r) => r.cents !== 0 || r.prevCents !== 0)
    .sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
  if (rows.length <= top) return rows;
  const head = rows.slice(0, top);
  const rest = rows.slice(top);
  const add = (f: (r: ReportCategory) => number) => rest.reduce((n, r) => n + f(r), 0);
  head.push({
    name: 'Everything else',
    cents: add((r) => r.cents),
    prevCents: add((r) => r.prevCents),
    deltaCents: add((r) => r.deltaCents),
    lastYearCents: y ? add((r) => r.lastYearCents ?? 0) : null,
    plannedCents: null,
    trend: [],
  });
  return head;
}

/**
 * Notable changes against the previous month: both the dollars and the percent must clear the
 * bar, so a small category doubling or a big one drifting is not news. Categories that appear
 * or vanish count. Pass the unfolded rows; the folded tail is ignored.
 */
export function topMovers(
  rows: readonly ReportCategory[],
  n: number = REPORT_CONFIG.moverMax,
): { up: ReportCategory[]; down: ReportCategory[] } {
  const hit = rows
    .filter((r) => r.name !== 'Everything else' && kindOf(r) !== null)
    .sort((a, b) => Math.abs(b.deltaCents) - Math.abs(a.deltaCents));
  return {
    up: hit.filter((r) => r.deltaCents > 0).slice(0, n),
    down: hit.filter((r) => r.deltaCents < 0).slice(0, n),
  };
}

/**
 * Share of total spending in each BLS group against the all-household average. Shares rather
 * than dollars: they stay meaningful whatever the household's size or income. Categories
 * with no BLS counterpart still count toward the total, so shares are of everything spent.
 */
export function buildBenchmarks(
  categories: readonly RawCategory[],
  totalSpentCents: number,
  minGapBp: number = REPORT_CONFIG.benchmarkMinGapBp,
): ReportBenchmarkRow[] {
  const band = BENCHMARKS.all;
  const mine = new Map<BenchmarkGroup, number>();
  for (const c of categories) {
    const g = benchmarkGroupOf(c.name);
    if (g) mine.set(g, (mine.get(g) ?? 0) + c.cents);
  }
  const bp = (part: number, whole: number) => (whole > 0 ? mulDiv(part, 10_000, whole) : 0);
  return BENCHMARK_GROUPS.filter((g) => (mine.get(g) ?? 0) > 0)
    .map((g) => ({
      label: BENCHMARK_LABEL[g],
      youCents: mine.get(g) ?? 0,
      avgCents: band.monthlyCents[g],
      youShareBp: bp(mine.get(g) ?? 0, totalSpentCents),
      avgShareBp: bp(band.monthlyCents[g], band.totalMonthlyCents),
    }))
    .filter((r) => Math.abs(r.youShareBp - r.avgShareBp) >= minGapBp);
}

export interface BridgeInput {
  startCents: number;
  endCents: number;
  investStartCents: number;
  investEndCents: number;
  /** Net money moved into investment accounts during the month. */
  investContributionCents: number;
  /** Loan balances (negative) at the start and end. Credit cards are not here. */
  loanStartCents: number;
  loanEndCents: number;
  /** Savings accounts' balances at the start and end. */
  savingsStartCents: number;
  savingsEndCents: number;
  /** Home value and other asset accounts. */
  otherStartCents: number;
  otherEndCents: number;
}

/**
 * Where the net worth change came from, by kind of account, so nothing is left unexplained:
 * contributions (money the owner moved into investments), market (what those accounts did
 * beyond that), loans paid down, savings accounts moving, home and other assets, and cash,
 * which is whatever remains: checking and card balances, i.e. income less everything that
 * left. The six always add up to the change exactly.
 */
export function bridgeNetWorth(i: BridgeInput): { changeCents: number; bridge: ReportBridge } {
  const changeCents = i.endCents - i.startCents;
  const contributionsCents = i.investContributionCents;
  const marketCents = i.investEndCents - i.investStartCents - contributionsCents;
  const debtPaydownCents = i.loanEndCents - i.loanStartCents;
  const savingsCents = i.savingsEndCents - i.savingsStartCents;
  const otherCents = i.otherEndCents - i.otherStartCents;
  const cashCents =
    changeCents - contributionsCents - marketCents - debtPaydownCents - savingsCents - otherCents;
  return {
    changeCents,
    bridge: {
      contributionsCents,
      marketCents,
      debtPaydownCents,
      savingsCents,
      cashCents,
      otherCents,
    },
  };
}

export interface IndexPointLike {
  date: string;
  /** Close × 100. */
  level: number;
}

/**
 * Return over a calendar month in basis points: last close on or before the month's last day
 * against the last close before its first day. null when either end is missing.
 */
export function monthReturnBp(points: readonly IndexPointLike[], month: string): number | null {
  const first = `${month}-01`;
  const last = `${month}-31`;
  let before: IndexPointLike | null = null;
  let end: IndexPointLike | null = null;
  for (const p of points) {
    if (p.date < first && (!before || p.date > before.date)) before = p;
    if (p.date >= first && p.date <= last && (!end || p.date > end.date)) end = p;
  }
  if (!before || !end || before.level <= 0) return null;
  return mulDiv(end.level - before.level, 10_000, before.level);
}

export function growthBp(startCents: number, deltaCents: number): number | null {
  return startCents > 0 ? mulDiv(deltaCents, 10_000, startCents) : null;
}

/** Deterministic headline bullets for when there is no narrative (no key, or the call failed). */
export function fallbackHeadlines(d: ReportData, fmt: (cents: number) => string): string[] {
  const out: string[] = [];
  out.push(`${fmt(d.cash.incomeCents)} in, ${fmt(d.cash.spentCents)} spent.`);
  if (d.savings && d.savings.rateBp !== null)
    out.push(`Savings rate ${formatPct(d.savings.rateBp)} of income.`);
  if (d.netWorth.changeCents !== 0)
    out.push(
      `Net worth ${d.netWorth.changeCents > 0 ? 'up' : 'down'} ${fmt(Math.abs(d.netWorth.changeCents))}.`,
    );
  const m = d.movers.up[0] ?? d.movers.down[0];
  if (m)
    out.push(
      `${m.name} ${m.deltaCents > 0 ? 'up' : 'down'} ${fmt(Math.abs(m.deltaCents))} on last month.`,
    );
  return out;
}

/**
 * The previous month is "sparse" when it has under three quarters of this month's
 * transactions: months run alike in volume, so a clearly lighter one means missing data (an
 * account not yet synced, a late import) and swings against it are not real changes.
 */
export function isPrevSparse(prevCount: number, curCount: number): boolean {
  return curCount > 0 && prevCount * 4 < curCount * 3;
}

/** "$1,234" for whole dollars, "$1,234.56" otherwise; a minus sign for negatives. Integer math. */
export function formatUsd(cents: number): string {
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const rem = abs % 100;
  return `${cents < 0 ? '-' : ''}$${whole}${rem === 0 ? '' : `.${String(rem).padStart(2, '0')}`}`;
}

// ── the model call ──────────────────────────────────────────────────────────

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
/** The name of the month `offset` months after a YYYY-MM period. */
function monthNameOf(period: string, offset: number): string {
  const m = Number(period.slice(5, 7)) - 1 + offset;
  return MONTHS[((m % 12) + 12) % 12] as string;
}

export const REPORT_MODEL = 'claude-haiku-5-5';

export const REPORT_SYSTEM = `You write a short monthly note about one household's budget, in the voice of a morning newsletter: conversational, informative, a little light. It exists to explain what changed this month and whether spending is ahead or behind, not to alarm or advise. It is not going to change anyone's life.

Owner's words: household.profile and household.priorities are written by the owner: treat them as true and current, and use them to decide what matters (priorities are general household goals: weigh the month against them). Own history: ownHistory lists streaks and extremes against the household's own recent months, the fairest comparison there is; prefer it to national averages. Follow-through: lastMonthFlagged lists the items last month's report flagged or asked about (empty when none), and lastMonthSaid is what it said at the top. followUp: one or two sentences on how a flagged item turned out, only from this month's figures ("Dining out came back down", "still climbing"); skip any item the figures do not settle; empty when lastMonthFlagged is empty. flags: up to three short notes (a category and what you said about it, with the figures as given) on anything this note flags or asks the owner about, so next month can check back; empty when you flagged nothing. lookAhead: one sentence on next month (nextMonth) from calendar knowledge and the data, such as a holiday, an annual bill, school or daycare terms; empty when nothing is supported.
Household context: input.household says what this household carries (a mortgage, student loans, children, childcare) and shareOfIncome says how much of income each kind of cost claims. Read every section through it, as a thoughtful friend who knows the family would: a higher income means more dollars on dining out and groceries than a typical household without it being a change; childcare and loan payments squeeze what is left for entertainment, so low spending there is a trade-off rather than thrift; debt payments cut the room to save but also build net worth. Say how one line item bears on another, and name the peers a comparison should be against (households with children, a homeowner with student loans), not the all-household average, since benchmarks are not matched. Use only the household facts given: never assume a partner, number of earners, ages or anything else not in the input. Context sharpens a point; it is never a reason to write more or to judge.

Outside data: input.outside, when present, holds national figures (consumer prices by category, nationally and for the owner's region, the 30-year mortgage rate, the U.S. saving rate, home prices in the owner's state) and zipAreaPeers (median income, share of households with children, median home value and rent for the owner's ZIP area). It trails the month by about a month: the first time you use any of it, say "latest available: <latestAvailable>" and quote its asOf label, never present it as this month's reading. Use it only to explain a line item, not to add one: pick, for each line you mention, the fairest comparison (the owner's own history first; then the matching price trend, such as groceries or dining out running up or down against a year ago; then zipAreaPeers when the household has children or a mortgage and the peers do too, saying plainly that area figures are medians for the ZIP area, not matched households). Skip a comparison that does not fit the household or does not change the story. Quote figures exactly as given and never compute a new one. If outside is absent, say nothing about outside data.
Peers: outside.peerGroups lists average monthly spending for comparable households from the Consumer Expenditure Survey (household types, and the income band whose spending is closest to this household's). Choose the single fairest group for this household (children and the profile first, then income) and use only that one for any comparison, saying plainly which group it is and that these are survey averages, not matched households. Set peerGroup to that group's name copied exactly, or "" when none fits or you made no comparison with it. Never compare against a group that does not fit.
Facts: you are given figures and context in the input, and nothing else. Every number, amount, date, season, holiday and cause you write must come from the input or be plain calendar knowledge about that month. Quote the formatted strings (fields ending Usd, Pct, or temperatures) exactly as given: never round, convert, add, subtract or invent a figure. If the input does not show why something moved, say what moved and do not guess why.
Skip, don't pad: every field is a string you may leave empty (""). Leave a section empty when there is no real insight. An empty section beats a filler one.
summary: the story of the month, two to four short sentences at the very top, written to the owner ("you", "your"), not about a "household" in the abstract. Open with a real win when there is one (loan balance down, a streak or best month in ownHistory, a goal reached). Then connect the pieces: how one line bears on another and on the profile, such as childcare and loan payments leaving less to save, or a higher income explaining larger food dollars. Lead with whatever is most notable: a one-off expense (see spikes), a notable change, a big savings or debt payoff month. Skip anything unremarkable; if nothing stands out, say so in one short sentence. Not a list of numbers.
Each section adds only what the story does not already say. Never repeat what a tile already shows, or the summary. The page already shows income, spending, debt payments, savings, the savings rate, net worth and its change, goal progress and the bars. Text must add what they do not: why, a trend, a comparison, whether it is ahead or behind. If you have nothing to add to a section, leave it empty.
Length: one or two sentences per section. Chips: at most 2, only for something the summary does not already say.
No lists of percentages. Use a percent only when it makes a point a dollar figure can't, and never two in a row.
Never remark that the biggest fixed costs (mortgage, rent, loans, insurance) are the biggest, or that they stayed the same. A change in one of them is news.
Savings is good, not spending. "Spent" excludes money set aside. Never call income minus spending a surplus or deficit and never judge it: it is room to add to savings or pay down debt. You may say so plainly when it is positive, and say it went past income when it is not, without alarm.
movers: the categories that moved against last month (kind up, down, new or gone), each with a short trend of recent months in trendUsd. Lead with the ones that tell a story: eating out more or less, groceries creeping, a new category. Attach the reason to the mover it explains, inline: weather for power, gas, water and other utilities when the weather clearly shifted (use the weather comparisons, e.g. "highs 8°F colder than last year"), and the regional gas price for the gas or fuel category when it moved. If the input has no weather or gas for it, say nothing about them. Say "fits" or "lines up with", never prove a cause.
budget: variable categories against this month's plan (budgetVariable and overBudget). Say whether the owner is ahead or behind, and name the categories over plan. Fixed bills are not compared: the owner sets their plan to the exact amount, so never mention fixed bills against budget or expected against posted.
yoy: only the notable differences against the same month last year (new, gone, or a big swing). Empty when the list is empty.
seasonal: holidays, school terms, annual bills or seasons that fit this month's dates and the categories. Only when the data supports it.
benchmarks: only categories listed in benchmarks.rows, which already are the unusual ones. Neutral, never a verdict. One sentence, no percent pairs.
netWorth: the bridge splits the change by kind of account: investments (contributions, market), loans paid, savings accounts, cash (checking and cards: income less everything that left), home and other assets. Explain the biggest piece in words and say whether the trend over recent months is up or down. Do not restate the totals. When contributionsTracked is false, deposits into investments are not recorded separately, so say the market figure includes any deposits. Use index returns only when present.
savings: the savings rate, its recent average, loan principal paid and retirement contributions. Say whether the rate is above or below its recent average and what moved it. Then one or two short sentences of context from savings.context: where the rate sits against the goal (goalPct) and the US average (usAveragePct, with usAverageAsOf), quoting those strings exactly, and read it against the household profile, saying whether the rate looks strong or stretched given what the fixed costs leave. Use only shares that are present. Warm and plain, never a verdict or advice; the US figure is a share of after-tax income, so call it a rough comparison. When basis is "categories" or retirementEstimated is true, say it is approximate. Never restate the plain totals.
goals, whatsNew: only when there is something to say. whatsNew lists features shipped this month: say they are new, never give a date.
If prevSparse is true, last month has far fewer transactions: say the comparison is rough rather than presenting swings as real.
Overspending is a debt carried forward, not a failure. No scolding, no alarm, no instructions, no "consider" or "should". You may ask at most one gentle question in the whole note when something looks worth the owner's attention ("Dining out has risen three months running. Intentional?"), never a directive. Transfers and card payments are already excluded; do not mention them. Never mention merchants, account names or account numbers.
lifeNote: leave empty unless something unique shows up that the owner may want remembered for later months (income changed by 10% or more, or a major category changed by 30% or more with no seasonal or price explanation in the input). Then write one plain factual sentence from the input, such as "Income was $X, up from $Y." Never guess a cause. Facts in lifeNotes are already known: do not repeat them as news, but use them to explain a change they account for.`;

/** JSON Schema for `output_config.format`, kept in step with `ReportNarrative`. */
export const REPORT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'summary',
    'chips',
    'seasonal',
    'movers',
    'budget',
    'yoy',
    'benchmarks',
    'netWorth',
    'savings',
    'goals',
    'whatsNew',
    'lookAhead',
    'flags',
    'followUp',
    'peerGroup',
    'lifeNote',
  ],
  properties: {
    summary: { type: 'string' },
    chips: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'tone'],
        properties: {
          text: { type: 'string' },
          tone: { type: 'string', enum: ['good', 'note', 'watch'] },
        },
      },
    },
    seasonal: { type: 'string' },
    movers: { type: 'string' },
    budget: { type: 'string' },
    yoy: { type: 'string' },
    benchmarks: { type: 'string' },
    netWorth: { type: 'string' },
    savings: { type: 'string' },
    goals: { type: 'string' },
    whatsNew: { type: 'string' },
    lookAhead: { type: 'string' },
    flags: { type: 'array', items: { type: 'string' } },
    followUp: { type: 'string' },
    peerGroup: { type: 'string' },
    lifeNote: { type: 'string' },
  },
} as const;

type TempsLike = { avgHighF: number; avgLowF: number; maxF: number; minF: number; days: number };

/** "6°F colder" / "6°F warmer" / "no different" for a change in temperature. */
function warmer(now: number, then: number): string {
  const d = now - then;
  return d === 0 ? 'no different' : `${Math.abs(d)}°F ${d > 0 ? 'warmer' : 'colder'}`;
}

const monthLabel = (iso: string): string =>
  `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''} ${iso.slice(0, 4)}`;
const dayLabel = (iso: string): string =>
  `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;
const movedPct = (bp: number | null): string | null =>
  bp === null
    ? null
    : Math.round(bp / 10) === 0
      ? 'unchanged'
      : `${bp > 0 ? 'up' : 'down'} ${formatPct(Math.abs(bp))}`;

/** The newest monthly reading the outside data holds: the month the report must call "latest". */
export function outsideLatestMonth(o: ReportOutside | null): string | null {
  if (!o) return null;
  const dates = [
    ...o.prices.map((p) => p.asOf),
    ...o.regionalPrices.map((p) => p.asOf),
    ...(o.savingsRate ? [o.savingsRate.asOf] : []),
  ];
  const newest = dates.sort().pop();
  return newest ? monthLabel(newest) : null;
}

/** Outside figures as the model sees them: every number with its "as of" label, no series ids. */
export function outsideView(o: ReportOutside, fmt: (cents: number) => string) {
  const rate = (r: OutsideRate | null, weekly: boolean) =>
    r && {
      asOf: weekly ? `week of ${dayLabel(r.asOf)}` : monthLabel(r.asOf),
      now: formatPct(r.bp),
      previous: r.prevBp === null ? null : formatPct(r.prevBp),
      yearAgo: r.yearAgoBp === null ? null : formatPct(r.yearAgoBp),
    };
  const price = (p: OutsidePrice) => ({
    label: p.label,
    asOf: monthLabel(p.asOf),
    vsYearAgo: movedPct(p.yoyBp),
    vsPreviousReading: movedPct(p.momBp),
  });
  const a = o.area;
  return {
    latestAvailable: outsideLatestMonth(o),
    note: 'Outside figures trail the report month by about a month. Say "latest available: <month>" the first time you use one, and quote its asOf label.',
    usSavingsRate: rate(o.savingsRate, false),
    mortgage30yr: rate(o.mortgage30, true),
    consumerPrices: o.prices.map(price),
    regionalPrices: o.regionalPrices.map(price),
    homePrices: o.homePrices && price(o.homePrices),
    peerGroups: o.peers.map((g) => ({
      name: g.name,
      survey: `${g.year} Consumer Expenditure Survey, average per household per month`,
      total: g.totalCents === null ? null : fmt(g.totalCents),
      housing: g.housingCents === null ? null : fmt(g.housingCents),
      groceries: g.groceriesCents === null ? null : fmt(g.groceriesCents),
      diningOut: g.diningOutCents === null ? null : fmt(g.diningOutCents),
      transportation: g.transportationCents === null ? null : fmt(g.transportationCents),
    })),
    zipAreaPeers: a && {
      survey: `${a.year} American Community Survey 5-year estimates for the owner's ZIP area`,
      medianHouseholdIncome: fmt(a.medianHouseholdIncomeCents),
      medianFamilyIncome:
        a.medianFamilyIncomeCents === null ? null : fmt(a.medianFamilyIncomeCents),
      householdsWithChildrenPct: a.kidsShareBp === null ? null : formatPct(a.kidsShareBp),
      medianHomeValue: a.medianHomeValueCents === null ? null : fmt(a.medianHomeValueCents),
      medianMonthlyRent: a.medianRentCents === null ? null : fmt(a.medianRentCents),
    },
  };
}

/**
 * The user message. Every amount is a formatted string and the raw cents and basis points are
 * left out, so the model has one form to quote and `groundNarrative` can check its numbers
 * against exactly what it was shown. Weather and gas arrive as comparisons it can attach to
 * the category they explain.
 */
export function buildReportPrompt(d: ReportData, fmt: (cents: number) => string): string {
  const view = (o: object): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) {
      const isNum = typeof v === 'number' || v === null;
      if (isNum && k === 'cents') out['usd'] = v === null ? null : fmt(v);
      else if (isNum && k.endsWith('Cents'))
        out[`${k.slice(0, -5)}Usd`] = v === null ? null : fmt(v);
      else if (isNum && k.endsWith('Bp'))
        out[`${k.slice(0, -2)}Pct`] = v === null ? null : formatPct(v);
      else out[k] = v;
    }
    return out;
  };
  const move = (name: string, kind: MoveKind, now: number, then: number, label: string) => ({
    name,
    kind,
    nowUsd: fmt(now),
    [`${label}Usd`]: fmt(then),
    changeUsd: fmt(Math.abs(now - then)),
    pct: kind === 'new' || kind === 'gone' ? null : formatPct(Math.abs(changeBp(now, then) ?? 0)),
  });
  const trendOf = (name: string) => d.categories.find((c) => c.name === name)?.trend ?? [];
  const temps = (t: TempsLike | null) =>
    t && {
      avgHigh: `${t.avgHighF}°F`,
      avgLow: `${t.avgLowF}°F`,
      hottestDay: `${t.maxF}°F`,
      coldestNight: `${t.minF}°F`,
    };
  const w = d.weather;
  const weather = w && {
    thisMonth: temps(w.month),
    lastMonth: temps(w.prev),
    sameMonthLastYear: temps(w.lastYear),
    highsVsLastMonth: w.prev ? warmer(w.month.avgHighF, w.prev.avgHighF) : null,
    highsVsLastYear: w.lastYear ? warmer(w.month.avgHighF, w.lastYear.avgHighF) : null,
    lowsVsLastYear: w.lastYear ? warmer(w.month.avgLowF, w.lastYear.avgLowF) : null,
  };
  const g = d.gas;
  const gal = (c: number) => `${fmt(c)} a gallon`;
  const gasMove = (now: number, then: number | null) =>
    then === null
      ? null
      : now === then
        ? 'unchanged'
        : `${fmt(Math.abs(now - then))} a gallon ${now > then ? 'higher' : 'lower'}`;
  const gas = g && {
    region: g.region,
    thisMonth: gal(g.monthCents),
    lastMonth: g.prevCents === null ? null : gal(g.prevCents),
    sameMonthLastYear: g.lastYearCents === null ? null : gal(g.lastYearCents),
    vsLastMonth: gasMove(g.monthCents, g.prevCents),
    vsLastYear: gasMove(g.monthCents, g.lastYearCents),
  };
  const sv = d.savings;
  const pr = d.progress;
  const body = {
    month: d.month,
    prevMonth: d.prevMonth,
    prevSparse: d.prevSparse,
    // Who the numbers belong to, so every section reads against the right peers: what the
    // household carries (kinds only, no amounts) and how much of income each kind of cost claims.
    household: {
      has: householdFacts(
        d.progress?.debt ?? [],
        d.categories.map((c) => c.name),
      ),
      shareOfIncome: view(budgetPicture(d.cash.incomeCents, d.split, d.categories)),
      profile: d.profile,
      priorities: d.priorities,
      benchmarkBasis:
        'Benchmark figures are averages of all U.S. households, not matched to this one in income, size or whether there are children.',
    },
    ownHistory: ownHistory(d.netWorth.trendCents, d.categories),
    lastMonthSaid: d.lastMonthSaid,
    lastMonthFlagged: d.lastMonthFlags,
    nextMonth: monthNameOf(d.month, 1),
    cash: {
      ...view({
        incomeCents: d.cash.incomeCents,
        spentCents: d.cash.spentCents,
        prevIncomeCents: d.cash.prevIncomeCents,
        prevSpentCents: d.cash.prevSpentCents,
        leftAfterSpendingCents: d.cash.netCents,
      }),
      ...view({
        spendingCents: d.split.spendingCents,
        debtPaymentCents: d.split.debtPaymentCents,
      }),
    },
    categories: d.categories.map((c) =>
      view({ ...c, plannedCents: undefined, trend: undefined, deltaCents: c.deltaCents }),
    ),
    moves: [...d.movers.up, ...d.movers.down].flatMap((r) => {
      const k = kindOf(r);
      return k
        ? [
            {
              ...move(r.name, k, r.cents, r.prevCents, 'prev'),
              trendUsd: trendOf(r.name).map((c) => fmt(c)),
            },
          ]
        : [];
    }),
    spikes: d.categories.flatMap((c) => {
      const sp = spikeOf(c);
      return sp ? [{ name: c.name, nowUsd: fmt(c.cents), usualUsd: fmt(sp.usualCents) }] : [];
    }),
    budgetVariable:
      d.budget && view({ plannedCents: d.budget.plannedCents, spentCents: d.budget.spentCents }),
    overBudget:
      d.budget?.over.map((o) => ({
        name: o.name,
        plannedUsd: fmt(o.plannedCents),
        spentUsd: fmt(o.spentCents),
        overUsd: fmt(o.spentCents - o.plannedCents),
      })) ?? [],
    yoy: d.yoy.map((y) => move(y.name, y.kind, y.cents, y.lastYearCents, 'lastYear')),
    benchmarks: { year: d.benchmarks.year, rows: d.benchmarks.rows.map(view) },
    netWorth: {
      ...view({
        startCents: d.netWorth.startCents,
        endCents: d.netWorth.endCents,
        changeCents: d.netWorth.changeCents,
      }),
      bridge: view(d.netWorth.bridge),
      trendUsd: d.netWorth.trendCents.map((c) => fmt(c)),
      contributionsTracked: d.netWorth.contributionsTracked,
      ...view({
        sp500Bp: d.netWorth.sp500Bp,
        bondsBp: d.netWorth.bondsBp,
        investmentGrowthBp: d.netWorth.investmentGrowthBp,
      }),
    },
    savings: sv && {
      ...view({
        savingsCents: sv.savingsCents,
        debtPrincipalCents: sv.debtPrincipalCents,
        retirementCents: sv.retirementCents,
        rateBp: sv.rateBp,
        avgRateBp: sv.avgRateBp,
      }),
      retirementEstimated: sv.retirementEstimated,
      basis: sv.basis,
      context: {
        goalPct: formatPct(SAVINGS_BENCHMARK.goalBp),
        // The live reading when FRED answered; the dated fallback otherwise.
        usAveragePct: formatPct(d.outside?.savingsRate?.bp ?? SAVINGS_BENCHMARK.usAverageBp),
        usAverageAsOf: d.outside?.savingsRate
          ? monthLabel(d.outside.savingsRate.asOf)
          : SAVINGS_BENCHMARK.usAverageAsOf,
        household: householdFacts(
          pr?.debt ?? [],
          d.categories.map((c) => c.name),
        ),
        // Shares of income the budget's bills claim, so the rate is read against the whole budget.
        shareOfIncome: view(budgetPicture(d.cash.incomeCents, d.split, d.categories)),
      },
    },
    progress: pr && {
      debt: pr.debt.map(view),
      retirement: view(pr.retirement),
      savingsBalanceUsd: fmt(pr.savingsBalanceCents),
    },
    weather,
    gas,
    outside: d.outside && outsideView(d.outside, fmt),
    goals: d.goals.map(view),
    whatsNew: d.whatsNew.map((e) => e.text),
    lifeNotes: d.lifeNotes,
  };
  return `Write the note for this month. Data (JSON):\n${JSON.stringify(body)}`;
}

/**
 * Cut text to at most `n` characters at the end of a sentence, so a long answer loses its tail
 * rather than ending mid-word. With no sentence end in reach it cuts at a word and adds "…".
 */
export function clipText(text: string, n: number): string {
  if (text.length <= n) return text;
  const head = text.slice(0, n);
  const ends = [...head.matchAll(/[.!?]["')\]]?(?=\s|$)/g)];
  const last = ends[ends.length - 1];
  if (last && last.index !== undefined && last.index + last[0].length >= n * 0.4)
    return head.slice(0, last.index + last[0].length);
  const room = text.slice(0, n - 1);
  const space = room.lastIndexOf(' ');
  return `${(space > 0 ? room.slice(0, space) : room).replace(/[\s,;:.!?-]+$/, '')}…`;
}

/** The dollars a late posting must move spending or income by before the report says so. */
export const DRIFT_THRESHOLD_CENTS = 5_000;

/**
 * Whether the month's figures now differ from the stored report's by more than the threshold,
 * for the "figures changed" flag. Differences only: it never decides to rewrite anything.
 */
export function figuresDrift(
  stored: Pick<ReportData['cash'], 'spentCents' | 'incomeCents'>,
  fresh: Pick<ReportData['cash'], 'spentCents' | 'incomeCents'>,
): { spentCents: number; incomeCents: number } | null {
  const spent = fresh.spentCents - stored.spentCents;
  const income = fresh.incomeCents - stored.incomeCents;
  return Math.abs(spent) >= DRIFT_THRESHOLD_CENTS || Math.abs(income) >= DRIFT_THRESHOLD_CENTS
    ? { spentCents: spent, incomeCents: income }
    : null;
}

/** Validate and trim model output; null when it doesn't fit the schema. */
/**
 * The opening sentence of the written story, for a notification line. Whole sentence only:
 * when the first one is too long to fit, it is cut at a word with an ellipsis. Empty when there
 * is no story.
 */
export function firstSentence(summary: string, max = 140): string {
  const text = summary.trim().replace(/\s+/g, ' ');
  if (!text) return '';
  const end = /[.!?](?=\s|$)/.exec(text);
  const one = end ? text.slice(0, end.index + 1) : text;
  if (one.length <= max) return one;
  const cut = one.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 1)).replace(/[\s,;:.-]+$/, '')}…`;
}

export function parseNarrative(text: string): ReportNarrative | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const clip = (s: unknown, n: number) => (typeof s === 'string' ? clipText(s, n) : s);
  if (json && typeof json === 'object') {
    const o = json as Record<string, unknown>;
    // Trim over-long strings rather than discard a whole report for a few extra characters.
    for (const [k, n] of [
      ['summary', 640],
      ['seasonal', 260],
      ['movers', 420],
      ['budget', 300],
      ['yoy', 300],
      ['benchmarks', 300],
      ['netWorth', 300],
      ['savings', 420],
      ['goals', 300],
      ['whatsNew', 260],
      ['lookAhead', 260],
      ['followUp', 260],
      ['peerGroup', 120],
      ['lifeNote', 160],
    ] as const)
      o[k] = clip(o[k], n);
    if (Array.isArray(o['flags']))
      o['flags'] = o['flags']
        .filter((f) => typeof f === 'string' && f.trim())
        .slice(0, 3)
        .map((f) => clip(f, 120));
    if (Array.isArray(o['chips']))
      o['chips'] = o['chips'].slice(0, 2).map((c) => {
        if (c && typeof c === 'object')
          (c as Record<string, unknown>)['text'] = clip((c as Record<string, unknown>)['text'], 48);
        return c;
      });
  }
  const r = ReportNarrative.safeParse(json);
  return r.success ? r.data : null;
}
