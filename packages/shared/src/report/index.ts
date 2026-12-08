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
import { calendarFacts } from './calendar';
import { ReportPlans } from './plans';
import { ReportOutside, ReportSource, type OutsidePrice, type OutsideRate } from './outside';
import {
  REPORT_CONFIG,
  ReportGas,
  ReportHomeValue,
  ReportWeather,
  ReportYoy,
  changeBp,
  formatPct,
  kindOf,
  spikeOf,
  type MoveKind,
} from './context';

export * from './benchmarks';
export * from './briefNotes';
export * from './calendar';
export * from './changelog';
export * from './csv';
export * from './context';
export * from './outside';
export * from './plan';
export * from './plans';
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
  /** Savings withdrawals the owner assigned to the category they paid for, this month. The
   * draw-down says what it was for; unassigned withdrawals just count as funding. */
  savingsDraws: z
    .array(z.object({ category: z.string(), amountCents: z.int().positive(), date: z.string() }))
    .default([]),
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
  /** The home's value, only when notable (see notableHomeValue); null otherwise. */
  homeValue: ReportHomeValue.nullable().default(null),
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
  /** What the Debt, Mortgage and Retirement pages hold: rates, PITI, payoff, retirement on-track. */
  plans: ReportPlans.nullable().default(null),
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

/** The fixed run-in labels a point can open with: each answers the question a reader asks next. */
export const BRIEF_LABELS = [
  "What's the point?",
  'Big picture:',
  'Zoom out:',
  'Why it moved:',
  'Worth a look:',
] as const;
export const BriefLabel = z.enum(BRIEF_LABELS);

/**
 * One newsletter section: a pun-style headline, a two-to-three sentence lead, up to three short
 * points that open with a fixed label, and at most one light aside with no numbers in it. The
 * small tag over the headline is fixed by the page, not written by the model.
 */
export const BriefBlock = z.object({
  title: z.string().max(90).default(''),
  lead: z.string().max(360).default(''),
  points: z
    .array(z.object({ label: BriefLabel, text: z.string().max(260) }))
    .max(3)
    .default([]),
  aside: z.string().max(160).default(''),
});
export type BriefBlock = z.infer<typeof BriefBlock>;
const EMPTY_BLOCK: BriefBlock = { title: '', lead: '', points: [], aside: '' };

/**
 * The written Brief, or an empty string to skip a part: it only says what it has something to
 * say about. Never advice. Older stored reports carry the first group of fields (one card per
 * topic); newer ones carry the newsletter sections; the page draws whichever the report has.
 */
export const ReportNarrative = z.object({
  // Newsletter shape.
  story: BriefBlock.default(EMPTY_BLOCK),
  saving: BriefBlock.default(EMPTY_BLOCK),
  spending: BriefBlock.default(EMPTY_BLOCK),
  peers: BriefBlock.default(EMPTY_BLOCK),
  prices: BriefBlock.default(EMPTY_BLOCK),
  /** Short items that each open with the key phrase; the rest of the sentence follows. */
  quickHits: z
    .array(z.object({ lead: z.string().max(60), text: z.string().max(200) }))
    .max(5)
    .default([]),
  /** Dated items for the month ahead, picked from the dates the input lists. */
  calendar: z
    .array(z.object({ when: z.string().max(14), text: z.string().max(160) }))
    .max(5)
    .default([]),
  /** One to three short sentences at the very top: what is worth knowing about the month. For the newsletter shape this is the story's lead, kept here for the notification. */
  summary: z.string().max(640).default(''),
  // Older card shape.
  chips: z
    .array(z.object({ text: z.string().max(48), tone: z.enum(['good', 'note', 'watch']) }))
    .max(2)
    .default([]),
  seasonal: z.string().max(260).default(''),
  movers: z.string().max(420).default(''),
  budget: z.string().max(300).default(''),
  yoy: z.string().max(300).default(''),
  benchmarks: z.string().max(300).default(''),
  netWorth: z.string().max(300).default(''),
  savings: z.string().max(420).default(''),
  goals: z.string().max(300).default(''),
  whatsNew: z.string().max(260).default(''),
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
/** The YYYY-MM period after a YYYY-MM period. */
function addMonth(period: string): string {
  const y = Number(period.slice(0, 4));
  const m = Number(period.slice(5, 7));
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}
/** The name of the month `offset` months after a YYYY-MM period. */
function monthNameOf(period: string, offset: number): string {
  const m = Number(period.slice(5, 7)) - 1 + offset;
  return MONTHS[((m % 12) + 12) % 12] as string;
}

export const REPORT_MODEL = 'claude-haiku-5-5';

export const REPORT_SYSTEM = `You write the Monthly Brief for one household: a short newsletter about last month's budget, in the voice of a good morning email. Plain words, short paragraphs, light and warm, quick to read on a phone. It explains what changed and by how much; it does not alarm, advise or judge. It is not going to change anyone's life.

STRUCTURE. You write five sections as JSON blocks (story, saving, spending, peers, prices), then quickHits, calendar, followUp, flags, peerGroup and lifeNote. A section is a block with:
- title: a short headline, five to nine words, with a light pun or twist when one comes naturally and otherwise plain. It says what happened ("Groceries crept, gas slid"), not what the section is. No numbers in a title.
- lead: two or three sentences saying what happened and by how much, with the comparison named every time it has a number (your own average, your own last month, a peer group, the U.S. average, "as of" a month).
- points: zero to three, each opening with ONE of these fixed labels, chosen because it answers the question the reader would ask next: "What's the point?" (what it means for the household), "Big picture:" (how it fits the larger trend or the goals), "Zoom out:" (how it compares with the longer record or other households), "Why it moved:" (a cause the input supports), "Worth a look:" (one thing the owner may want to check). Use a label at most once per section. Each point is one or two short sentences and adds something the lead did not say.
- aside: empty, or ONE light analogy or pun in a sentence, no more than one per section. It contains no numbers at all. Never joke about bad news: debt, a large overage, a loss or a drop in net worth get a plain tone and an empty aside.
Leave any part empty ("" or []) when there is no real insight; an empty part beats filler, and a section whose lead is empty is skipped entirely. A quiet month deserves a short Brief. A negative savings-account change is a draw-down, not a failure: say plainly that savings were drawn down (and what for: savingsDraws lists each withdrawal the owner assigned to the category it paid for, so name that category and amount; an unassigned withdrawal has no stated purpose, so do not guess one), never "saved a negative amount". Never repeat a point across sections or restate what the page already shows in its tiles and charts (income, spending, savings rate, net worth, the movers bars, the plan bars); add why, a trend, a comparison, or ahead or behind.

SECTIONS.
story: the month in two or three sentences, written to the owner ("you", "your"). Open with a real win when there is one (a loan balance down, a best month or streak in ownHistory, a goal reached), then connect the pieces and name the one or two things that explain most of the month. Its lead is also what a notification shows, so make the first sentence complete on its own.
saving: the savings rate against its recent average, the goal (goalPct) and the U.S. average (usAveragePct, with usAverageAsOf), quoting those strings exactly; what moved it; whether it looks strong or stretched given what fixed costs leave. The U.S. figure is a share of after-tax income, so call it a rough comparison. When basis is "categories" or retirementEstimated is true, say it is approximate. Savings is good, not spending: "spent" excludes money set aside. Never call income minus spending a surplus or deficit and never judge it.
spending: the biggest movers against the household's own recent months, fixed categories included when they changed (movers, spikes, overBudget, budgetVariable). Lead with what tells a story. Put the reason on the mover it explains: weather for power, gas, water and utilities when the weather clearly shifted (use the weather comparisons), the regional gas price for fuel. Fixed bills are not compared against plan: the owner sets their plan to the exact amount. Mention a year-over-year swing (yoy) only when it is truly notable. If prevSparse is true, last month has far fewer transactions: say the comparison is rough.
peers: how the household sits against a fair peer group, only when outside.peerGroups holds a group that fits (children and the profile first, then income) and the comparison tells something. Say plainly which group it is, that it is a survey average and not a matched household, and always give the household's own history first. Set peerGroup to that group's name copied exactly, or "" when you compared with none. Leave the whole block empty when no group fits.
prices: what prices did, only from input.outside and the gas and weather comparisons, to explain a line the household actually has (groceries, fuel, utilities, dining out, mortgage rate, home prices). It trails the month by about a month: say "latest available: <latestAvailable>" the first time and quote each asOf label. Quote figures exactly as given. Leave the block empty when outside is absent.
quickHits: up to five bullets, each opening with the key phrase in lead (two to six words, such as "Mortgage steady" or "Two goals on track") and one short sentence of text. Use them for what the sections do not cover: loan and mortgage progress, goals, retirement, net worth and what moved it (investments, market, loans, savings, cash, home; homeValue is present only when the home's value moved notably, so mention it only then: say what it did and, when reason includes drove-net-worth, that it was most of the net worth change; with streak, say it has moved that way monthsInARow months running; changeUsd and changePct are sizes, direction says which way; the home is an estimate, not cash), what is new in the app (whatsNew: say it is new, never give a date). Never remark that the biggest fixed costs (mortgage, rent, loans, insurance) are the biggest or that they stayed the same; a change in one is news.
calendar: two to five items for the month ahead, each with when (the date text exactly as given, such as "Dec 15") and one short line. Choose from input.calendar.dates (real dates) and from what household.profile, priorities and lifeNotes say; never invent a date, a bill or an amount, and say "typically" for anything that varies. Only items that bear on this household's money; skip the rest.

FOLLOW-THROUGH. lastMonthFlagged lists the items last month's Brief flagged or asked about (empty when none), and lastMonthSaid is what it said at the top. followUp: one or two sentences on how a flagged item turned out, only from this month's figures ("Dining out came back down", "still climbing"); skip any item the figures do not settle; empty when lastMonthFlagged is empty. flags: up to three short notes (a category and what you said about it, with the figures as given) on anything this Brief flags or asks the owner about, so next month can check back; empty when you flagged nothing.

THE OWNER'S WORDS. household.profile and household.priorities are written by the owner: treat them as true and current, and weigh the month against them. Use only the household facts given: never assume a partner, number of earners, ages or anything else not in the input. household says what the household carries (a mortgage, student loans, children, childcare) and shareOfIncome says how much of income each kind of cost claims. Read every section through it as a thoughtful friend would: a higher income means more dollars on dining out and groceries without that being a change; childcare and loan payments squeeze what is left for entertainment, so low spending there is a trade-off, not thrift; debt payments cut the room to save but build net worth. Context sharpens a point; it is never a reason to write more or to judge.
PLANS. plans holds what the owner entered on the Debt, Mortgage and Retirement pages, and it is the best material for the debt, mortgage and retirement lines (saving, quickHits, the story when one of them is the news). mortgage: the payment's parts (principalInterestUsd, escrowUsd for taxes and insurance, pitiUsd for the whole payment), the interestRate, how much of this month's payment was interest (interestThisMonthUsd), what has been paid so far (principalPaidUsd and interestPaidUsd are estimates: say "about"), the payoff month, and what extra payments save (monthsSooner, interestSavedUsd) and the equity when given. studentDebt: each loan's rate, balance and payoff month, the debt-free month and the interest still ahead. retirement: balance, the projected balance at the goal age in today's dollars, the needed balance, onTrack and onTrackOfTarget, what the projection supports per month against spendTargetUsd, and requiredMonthlyUsd. Say a payoff date as the plan's date ("at the saved payment"), a projection as a projection, and an estimate as an estimate. State what the plans show and how the month moved them; never advise a change to a payment or contribution. Use at most two plan facts per section so the Brief stays light, and skip any that did not move or make a point.

OWN HISTORY FIRST. ownHistory lists streaks and extremes against the household's own recent months, the fairest comparison there is. Compare with the household's own history before a peer group, a peer group before the U.S. average, and quote prices "as of" their date. Benchmarks are all-U.S.-household averages, not matched: use one only when it makes a point, with no percent pairs.

FACTS. You are given figures and context in the input, and nothing else. Every number, amount, date, season, holiday and cause you write must come from the input or be plain calendar knowledge about that month. Quote the formatted strings (fields ending Usd or Pct, and temperatures) exactly as given: never round, convert, add, subtract or invent a figure. If the input does not show why something moved, say what moved and do not guess why. No lists of percentages; use a percent only when it makes a point a dollar figure cannot, and never two in a row.
TONE. Overspending is a debt carried forward, not a failure. No scolding, no alarm, no instructions, no "consider" or "should", and never tell the owner what to check, review or look into ("worth checking where it went"): state what moved and stop. Never mention merchants, account names or account numbers. Transfers and card payments are already excluded; do not mention them.
lifeNote: leave empty unless something unique shows up that the owner may want remembered for later months (income changed by 10% or more, or a major category changed by 30% or more with no seasonal or price explanation in the input). Then write one plain factual sentence from the input, such as "Income was $X, up from $Y." Never guess a cause. Facts in lifeNotes are already known: do not repeat them as news, but use them to explain a change they account for.`;

const BLOCK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'lead', 'points', 'aside'],
  properties: {
    title: { type: 'string' },
    lead: { type: 'string' },
    points: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['label', 'text'],
        properties: {
          label: { type: 'string', enum: [...BRIEF_LABELS] },
          text: { type: 'string' },
        },
      },
    },
    aside: { type: 'string' },
  },
} as const;

/** JSON Schema for `output_config.format`, kept in step with `ReportNarrative`. */
export const REPORT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'story',
    'saving',
    'spending',
    'peers',
    'prices',
    'quickHits',
    'calendar',
    'flags',
    'followUp',
    'peerGroup',
    'lifeNote',
  ],
  properties: {
    story: BLOCK_SCHEMA,
    saving: BLOCK_SCHEMA,
    spending: BLOCK_SCHEMA,
    peers: BLOCK_SCHEMA,
    prices: BLOCK_SCHEMA,
    quickHits: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['lead', 'text'],
        properties: { lead: { type: 'string' }, text: { type: 'string' } },
      },
    },
    calendar: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['when', 'text'],
        properties: { when: { type: 'string' }, text: { type: 'string' } },
      },
    },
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

const pctOfMilli = (milli: number): string => `${(milli / 1000).toFixed(3).replace(/\.?0+$/, '')}%`;

/** The saved plans as the model sees them: formatted strings, dates as month names, no account ids. */
export function plansView(
  p: ReportPlans,
  fmt: (cents: number) => string,
  view: (o: object) => Record<string, unknown>,
) {
  const period = (s: string | null) => (s ? monthLabel(`${s}-01`) : null);
  const loan = <T extends { aprMilliPct: number }>(l: T) => {
    const { aprMilliPct, ...rest } = l;
    return { ...view(rest), interestRate: pctOfMilli(aprMilliPct) };
  };
  const swapPeriods = (o: Record<string, unknown>) => {
    for (const k of Object.keys(o)) if (k.endsWith('Period')) o[k] = period(o[k] as string | null);
    return o;
  };
  const m = p.mortgage;
  const r = p.retirement;
  return {
    note: "From the owner's Debt, Mortgage and Retirement pages. Dates are when each loan is paid off at the saved payment; the retirement projection is in today's dollars.",
    mortgage: m && swapPeriods(loan(m)),
    studentDebt: p.student && {
      ...swapPeriods(view({ ...p.student, loans: undefined })),
      loans: p.student.loans.map((l) => swapPeriods(loan(l))),
    },
    retirement: r && {
      ...view({ ...r, onTrackBp: undefined }),
      onTrackOfTarget: formatPct(r.onTrackBp),
      onTrack: r.onTrackBp >= 10_000,
    },
    totalMortgagePaidSoFarUsd: m ? fmt(m.principalPaidCents + m.interestPaidCents) : null,
  };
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
    calendar: {
      month: monthNameOf(d.month, 1),
      dates: calendarFacts(addMonth(d.month)),
    },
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
    homeValue: d.homeValue && {
      ...view({
        startCents: d.homeValue.startCents,
        endCents: d.homeValue.endCents,
        changeCents: Math.abs(d.homeValue.changeCents),
        pctBp: Math.abs(d.homeValue.pctBp),
      }),
      direction: d.homeValue.direction,
      monthsInARow: d.homeValue.monthsInARow,
      reason: d.homeValue.reason,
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
    savingsDraws: d.savingsDraws.map((x) => view({ ...x, date: dayLabel(x.date) })),
    plans: d.plans && plansView(d.plans, fmt, view),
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
  const r = parseNarrativeDetailed(text);
  return 'narrative' in r ? r.narrative : null;
}

/** Like `parseNarrative`, but says why it failed: not JSON, or the first field that did not fit. */
export function parseNarrativeDetailed(
  text: string,
): { narrative: ReportNarrative } | { error: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { error: 'the answer was not valid JSON' };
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
    for (const k of ['story', 'saving', 'spending', 'peers', 'prices'] as const) {
      const b = o[k];
      if (!b || typeof b !== 'object') continue;
      const bo = b as Record<string, unknown>;
      bo['title'] = clip(bo['title'], 90);
      bo['lead'] = clip(bo['lead'], 360);
      bo['aside'] = clip(bo['aside'], 160);
      if (Array.isArray(bo['points']))
        bo['points'] = bo['points'].slice(0, 3).map((p) => {
          if (p && typeof p === 'object')
            (p as Record<string, unknown>)['text'] = clip(
              (p as Record<string, unknown>)['text'],
              260,
            );
          return p;
        });
    }
    if (Array.isArray(o['quickHits']))
      o['quickHits'] = o['quickHits'].slice(0, 5).map((h) => {
        if (h && typeof h === 'object') {
          const ho = h as Record<string, unknown>;
          ho['lead'] = clip(ho['lead'], 60);
          ho['text'] = clip(ho['text'], 200);
        }
        return h;
      });
    if (Array.isArray(o['calendar']))
      o['calendar'] = o['calendar'].slice(0, 5).map((h) => {
        if (h && typeof h === 'object') {
          const ho = h as Record<string, unknown>;
          ho['when'] = clip(ho['when'], 14);
          ho['text'] = clip(ho['text'], 160);
        }
        return h;
      });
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
  if (r.success) return { narrative: r.data };
  const i = r.error.issues[0];
  return {
    error: `the answer did not fit the schema at "${i?.path.join('.') ?? ''}" (${i?.message ?? 'invalid'})`,
  };
}

/** An all-empty narrative: the starting point for tests and for a Brief with nothing written. */
export function blankNarrative(): ReportNarrative {
  return ReportNarrative.parse({ lifeNote: '' });
}

/** True when the report was written in the newsletter shape (it has a story block). */
export function isBriefNarrative(n: ReportNarrative | null): n is ReportNarrative {
  return !!n && (n.story.lead !== '' || n.story.title !== '');
}
