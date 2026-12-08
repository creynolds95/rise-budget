import { z } from 'zod';
import type { BriefBlock, RawCategory, ReportCategory, ReportNarrative } from './index';

/**
 * Context the model may mention beyond the owner's own figures (SPEC §12.6): what counts as a
 * notable change, weather, gas prices, and the check that keeps the written parts to the facts
 * it was given. Pure: no I/O.
 */

/** Thresholds for "worth a mention": a change must clear BOTH the dollars and the percent. */
export const REPORT_CONFIG = {
  moverMinCents: 5_000,
  moverMinPctBp: 2_500,
  moverMax: 5,
  yoyMinCents: 7_500,
  yoyMinPctBp: 5_000,
  yoyMax: 4,
  /** A benchmark is worth showing only when the share is this far from the average. */
  benchmarkMinGapBp: 400,
  /** A month this far above the category's usual, and by this much, is a one-off worth naming. */
  spikeMinCents: 10_000,
  /** Home value is news when it moves this much in a month (2%)... */
  homeMonthMinBp: 200,
  /** ...or keeps moving the same way this many months running (each by at least homeStreakStepBp)... */
  homeStreakMonths: 3,
  homeStreakStepBp: 10,
  /** ...or is most of the net worth change and moved at least this much (0.5%). */
  homeDriverMinBp: 50,
} as const;

// ── schemas ─────────────────────────────────────────────────────────────────

export const ReportYoy = z.object({
  name: z.string(),
  cents: z.int(),
  lastYearCents: z.int(),
  kind: z.enum(['new', 'gone', 'up', 'down']),
  /** Change against last year in basis points; null for new and gone. */
  pctBp: z.int().nullable(),
});
export type ReportYoy = z.infer<typeof ReportYoy>;

export const ReportTemps = z.object({
  avgHighF: z.int(),
  avgLowF: z.int(),
  maxF: z.int(),
  minF: z.int(),
  days: z.int(),
});
export type ReportTemps = z.infer<typeof ReportTemps>;

export const ReportWeather = z.object({
  month: ReportTemps,
  prev: ReportTemps.nullable(),
  lastYear: ReportTemps.nullable(),
});
export type ReportWeather = z.infer<typeof ReportWeather>;

/** Regular gasoline, whole cents per gallon, averaged over each month's weekly prices. */
export const ReportGas = z.object({
  region: z.string(),
  monthCents: z.int(),
  prevCents: z.int().nullable(),
  lastYearCents: z.int().nullable(),
});
export type ReportGas = z.infer<typeof ReportGas>;

/** What the owner told the report about their life, kept for later months. */
export const LifeNote = z.object({
  month: z.string(),
  text: z.string().max(160),
  status: z.enum(['kept', 'dismissed']),
});
export type LifeNote = z.infer<typeof LifeNote>;

// ── movers and year over year ───────────────────────────────────────────────

export type MoveKind = 'up' | 'down' | 'new' | 'gone';

/** The percent change in basis points; null when there was nothing to compare with. */
export function changeBp(nowCents: number, thenCents: number): number | null {
  return thenCents > 0 ? Math.round(((nowCents - thenCents) * 10_000) / thenCents) : null;
}

/** How a category moved, or null when it is not worth a mention (under the dollar or percent bar). */
export function moveKind(
  nowCents: number,
  thenCents: number,
  minCents: number,
  minPctBp: number,
): MoveKind | null {
  const delta = nowCents - thenCents;
  if (Math.abs(delta) < minCents) return null;
  if (thenCents <= 0) return nowCents > 0 ? 'new' : null;
  if (nowCents === 0) return 'gone';
  const bp = changeBp(nowCents, thenCents);
  if (bp === null || Math.abs(bp) < minPctBp) return null;
  return delta > 0 ? 'up' : 'down';
}

/** A category well above its usual (the average of the months before) by enough dollars. */
export function spikeOf(r: ReportCategory): { usualCents: number } | null {
  const prior = r.trend.slice(0, -1);
  if (prior.length < 3 || r.name === 'Everything else') return null;
  const usualCents = Math.round(prior.reduce((n, v) => n + v, 0) / prior.length);
  return r.cents >= 2 * usualCents && r.cents - usualCents >= REPORT_CONFIG.spikeMinCents
    ? { usualCents }
    : null;
}

export function kindOf(r: ReportCategory): MoveKind | null {
  return moveKind(r.cents, r.prevCents, REPORT_CONFIG.moverMinCents, REPORT_CONFIG.moverMinPctBp);
}

/** Categories that moved against last year by enough dollars and percent, or appeared or vanished. */
export function yoyNotes(
  cur: readonly RawCategory[],
  lastYear: readonly RawCategory[] | null,
): ReportYoy[] {
  if (!lastYear || lastYear.length === 0) return [];
  const sum = (rows: readonly RawCategory[]) => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.name, (m.get(r.name) ?? 0) + r.cents);
    return m;
  };
  const c = sum(cur);
  const y = sum(lastYear);
  const out: ReportYoy[] = [];
  for (const name of new Set([...c.keys(), ...y.keys()])) {
    const cents = c.get(name) ?? 0;
    const lastYearCents = y.get(name) ?? 0;
    const kind = moveKind(
      cents,
      lastYearCents,
      REPORT_CONFIG.yoyMinCents,
      REPORT_CONFIG.yoyMinPctBp,
    );
    if (kind) out.push({ name, cents, lastYearCents, kind, pctBp: changeBp(cents, lastYearCents) });
  }
  return out
    .sort((a, b) => Math.abs(b.cents - b.lastYearCents) - Math.abs(a.cents - a.lastYearCents))
    .slice(0, REPORT_CONFIG.yoyMax);
}

// ── home value ──────────────────────────────────────────────────────────────

export const ReportHomeValue = z.object({
  startCents: z.int(),
  endCents: z.int(),
  changeCents: z.int(),
  pctBp: z.int(),
  /** Why it is in the Brief: one big month, a run in one direction, or most of the net worth change. */
  reason: z.array(z.enum(['big-move', 'streak', 'drove-net-worth'])).min(1),
  direction: z.enum(['up', 'down']),
  /** Months in a row it has moved this way, this one included (at least 1). */
  monthsInARow: z.int(),
});
export type ReportHomeValue = z.infer<typeof ReportHomeValue>;

/**
 * Home value for the Brief, only when it is notable (REPORT_CONFIG): a big month, three or more
 * months in the same direction, or most of the net worth change. `balances` are the account's
 * balances at the start of the first month and the end of each month, oldest first, so n
 * balances give n-1 months. null when it is not notable, or there is too little history.
 */
export function notableHomeValue(
  balances: readonly number[],
  netWorthChangeCents: number,
): ReportHomeValue | null {
  if (balances.length < 2) return null;
  const end = balances[balances.length - 1] as number;
  const start = balances[balances.length - 2] as number;
  if (start <= 0) return null;
  const changeCents = end - start;
  if (changeCents === 0) return null;
  const pctBp = changeBp(end, start) ?? 0;
  const direction = changeCents > 0 ? 'up' : 'down';
  let monthsInARow = 0;
  for (let i = balances.length - 1; i >= 1; i--) {
    const a = balances[i - 1] as number;
    const b = balances[i] as number;
    const bp = a > 0 ? (changeBp(b, a) ?? 0) : 0;
    const same =
      direction === 'up'
        ? bp >= REPORT_CONFIG.homeStreakStepBp
        : bp <= -REPORT_CONFIG.homeStreakStepBp;
    if (!same) break;
    monthsInARow++;
  }
  const reason: ReportHomeValue['reason'] = [];
  if (Math.abs(pctBp) >= REPORT_CONFIG.homeMonthMinBp) reason.push('big-move');
  if (monthsInARow >= REPORT_CONFIG.homeStreakMonths) reason.push('streak');
  if (
    Math.abs(pctBp) >= REPORT_CONFIG.homeDriverMinBp &&
    Math.sign(changeCents) === Math.sign(netWorthChangeCents) &&
    Math.abs(changeCents) * 2 > Math.abs(netWorthChangeCents)
  )
    reason.push('drove-net-worth');
  return reason.length === 0
    ? null
    : { startCents: start, endCents: end, changeCents, pctBp, reason, direction, monthsInARow };
}

// ── weather and gas ─────────────────────────────────────────────────────────

export interface WeatherDay {
  /** YYYY-MM-DD */
  date: string;
  highF: number;
  lowF: number;
}

/** Monthly highs and lows from daily readings; null when the month has none. */
export function monthWeather(days: readonly WeatherDay[], month: string): ReportTemps | null {
  const d = days.filter((x) => x.date.startsWith(`${month}-`));
  if (d.length === 0) return null;
  const avg = (f: (x: WeatherDay) => number) =>
    Math.round(d.reduce((n, x) => n + f(x), 0) / d.length);
  return {
    avgHighF: avg((x) => x.highF),
    avgLowF: avg((x) => x.lowF),
    maxF: Math.round(Math.max(...d.map((x) => x.highF))),
    minF: Math.round(Math.min(...d.map((x) => x.lowF))),
    days: d.length,
  };
}

export interface GasPoint {
  /** YYYY-MM-DD, the week's date. */
  date: string;
  /** Price per gallon in cents. */
  cents: number;
}

/** Average weekly price in the month, whole cents; null with no weeks. */
export function monthGasCents(points: readonly GasPoint[], month: string): number | null {
  const p = points.filter((x) => x.date.startsWith(`${month}-`));
  return p.length === 0 ? null : Math.round(p.reduce((n, x) => n + x.cents, 0) / p.length);
}

/** "3.012" → 301. Decimal text to whole cents without floats; null when it isn't a price. */
export function priceToCents(s: string): number | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s.trim());
  if (!m) return null;
  const frac = (m[2] ?? '').padEnd(3, '0');
  return Number(m[1]) * 100 + Number(frac.slice(0, 2)) + (Number(frac[2]) >= 5 ? 1 : 0);
}

/** EIA's retail gasoline regions (PADD sub-regions), by state. */
export const GAS_REGIONS: Record<string, { code: string; label: string; states: string }> = {
  newEngland: { code: 'R1X', label: 'New England', states: 'CT ME MA NH RI VT' },
  centralAtlantic: { code: 'R1Y', label: 'Central Atlantic', states: 'DE DC MD NJ NY PA' },
  lowerAtlantic: { code: 'R1Z', label: 'Lower Atlantic', states: 'FL GA NC SC VA WV' },
  midwest: {
    code: 'R20',
    label: 'Midwest',
    states: 'IL IN IA KS KY MI MN MO NE ND OH OK SD TN WI',
  },
  gulfCoast: { code: 'R30', label: 'Gulf Coast', states: 'AL AR LA MS NM TX' },
  rockyMountain: { code: 'R40', label: 'Rocky Mountain', states: 'CO ID MT UT WY' },
  westCoast: { code: 'R50', label: 'West Coast', states: 'AK AZ CA HI NV OR WA' },
};

export function gasRegionOf(state: string): { code: string; label: string } | null {
  const s = state.trim().toUpperCase();
  for (const r of Object.values(GAS_REGIONS))
    if (r.states.split(' ').includes(s)) return { code: r.code, label: r.label };
  return null;
}

// ── formatting for the prompt ───────────────────────────────────────────────

/** Basis points as text: "25%", "1.8%". Integer math. */
export function formatPct(bp: number): string {
  const abs = Math.abs(bp);
  const tenths = Math.round(abs / 10);
  const whole = Math.floor(tenths / 10);
  const t = tenths % 10;
  return `${bp < 0 ? '-' : ''}${whole}${t === 0 ? '' : `.${t}`}%`;
}

// ── keeping the written parts to the facts ──────────────────────────────────

const NUM = /(\$?)(\d[\d,]*(?:\.\d+)?)(%|°)?/g;

interface Tok {
  kind: '$' | '%' | '°' | '';
  value: string;
}

function tokens(text: string): Tok[] {
  const out: Tok[] = [];
  for (const m of text.matchAll(NUM)) {
    const kind = m[1] ? '$' : ((m[3] ?? '') as '%' | '°' | '');
    out.push({ kind: kind as Tok['kind'], value: (m[2] as string).replace(/,/g, '') });
  }
  return out;
}

/** The numbers (with their unit) that the model was given. */
export function allowedNumbers(input: string): Set<string> {
  const s = new Set<string>();
  for (const t of tokens(input)) {
    s.add(`${t.kind}${t.value}`);
    if (t.kind === '$' && t.value.includes('.')) s.add(`$${Math.round(Number(t.value))}`);
  }
  return s;
}

/** Every number in `text` appears in the input, with the same unit (dates and years pass). */
export function isGrounded(text: string, allowed: ReadonlySet<string>): boolean {
  const any = new Set([...allowed].map((a) => a.replace(/^[$%°]/, '')));
  return tokens(text).every((t) => {
    if (allowed.has(`${t.kind}${t.value}`)) return true;
    if (t.kind !== '') return false;
    const n = Number(t.value);
    if (any.has(t.value)) return true;
    return Number.isInteger(n) && ((n >= 1 && n <= 31) || (n >= 1990 && n <= 2100));
  });
}

export const sentences = (s: string): string[] =>
  s.split(/(?<=[.!?])\s+(?=[A-Z"'])/).filter(Boolean);

/**
 * Drop every sentence, bullet or chip that states a number the model was not given. Returns the
 * cleaned narrative and how many pieces went, so the caller can ask again.
 */
export function groundNarrative(
  n: ReportNarrative,
  input: string,
): { narrative: ReportNarrative; dropped: number } {
  const allowed = allowedNumbers(input);
  let dropped = 0;
  const keep = (s: string) => {
    const ok = isGrounded(s, allowed);
    if (!ok) dropped++;
    return ok;
  };
  const text = (s: string) => sentences(s).filter(keep).join(' ');
  // A light aside carries no numbers at all, grounded or not: humor never states a figure.
  const aside = (s: string) => {
    if (!s) return '';
    if (tokens(s).length === 0) return s;
    dropped++;
    return '';
  };
  const block = (b: BriefBlock): BriefBlock => {
    const lead = text(b.lead);
    // A section with no lead left is skipped whole: its points and headline would hang loose.
    if (!lead) return { title: '', lead: '', points: [], aside: '' };
    return {
      title: b.title && keep(b.title) ? b.title : '',
      lead,
      points: b.points.flatMap((p) => {
        const t = text(p.text);
        return t ? [{ label: p.label, text: t }] : [];
      }),
      aside: aside(b.aside),
    };
  };
  const story = block(n.story);
  const narrative: ReportNarrative = {
    story,
    saving: block(n.saving),
    spending: block(n.spending),
    peers: block(n.peers),
    prices: block(n.prices),
    quickHits: n.quickHits.flatMap((h) => {
      const t = text(h.text);
      return t && keep(h.lead) ? [{ lead: h.lead, text: t }] : [];
    }),
    calendar: n.calendar.flatMap((c) => {
      const t = text(c.text);
      return t && keep(c.when) ? [{ when: c.when, text: t }] : [];
    }),
    // The notification line reads the story's lead; older reports keep their own summary.
    summary: story.lead || text(n.summary),
    chips: n.chips.filter((c) => keep(c.text)),
    seasonal: text(n.seasonal),
    movers: text(n.movers),
    budget: text(n.budget),
    yoy: text(n.yoy),
    benchmarks: text(n.benchmarks),
    netWorth: text(n.netWorth),
    savings: text(n.savings),
    goals: text(n.goals),
    whatsNew: text(n.whatsNew),
    lookAhead: text(n.lookAhead),
    flags: n.flags.filter(keep),
    followUp: text(n.followUp),
    // Only a name the model was actually shown counts as a peer group.
    peerGroup: n.peerGroup && input.includes(JSON.stringify(n.peerGroup)) ? n.peerGroup : '',
    lifeNote: n.lifeNote && keep(n.lifeNote) ? n.lifeNote : '',
    ...(n.year ? { year: n.year } : {}),
  };
  return { narrative: tidyNarrative(narrative), dropped };
}

/** Numbers in a text, as unit-tagged strings: how two pieces of text are compared for overlap. */
const figuresOf = (s: string): string[] => tokens(s).map((t) => `${t.kind}${t.value}`);

/**
 * Final tidy of a grounded narrative: a chip that only repeats a figure the summary already
 * gives is cut, and chips are capped at two.
 */
export function tidyNarrative(n: ReportNarrative): ReportNarrative {
  const headline = new Set(figuresOf(n.summary));
  const chips = n.chips
    .filter((c) => {
      const f = figuresOf(c.text);
      return f.length === 0 || !f.every((x) => headline.has(x));
    })
    .slice(0, 2);
  return { ...n, chips };
}

/** The sections of the written brief the owner can rate, in page order. */
export const REPORT_SECTIONS = [
  'story',
  'followUp',
  'spending',
  'movers',
  'budget',
  'yoy',
  'savings',
  'netWorth',
  'benchmarks',
  'peers',
  'prices',
  'quickHits',
  'goals',
  'lookAhead',
] as const;
export const ReportSection = z.enum(REPORT_SECTIONS);
export type ReportSection = z.infer<typeof ReportSection>;

/** One vote per section per month: month (YYYY-MM) -> section -> up or down. */
export const ReportVotes = z.record(
  z.string().regex(/^\d{4}-\d{2}$/),
  z.partialRecord(ReportSection, z.enum(['up', 'down'])),
);
export type ReportVotes = z.infer<typeof ReportVotes>;

/** Keep the newest `months` months of votes. */
export function pruneVotes(votes: ReportVotes, months = 24): ReportVotes {
  const keep = Object.keys(votes).sort().slice(-months);
  return Object.fromEntries(keep.flatMap((m) => (votes[m] ? [[m, votes[m]]] : [])));
}

/** The last month of votes tallied per section, for prompt tuning. */
export function tallyVotes(votes: ReportVotes): Record<string, { up: number; down: number }> {
  const out: Record<string, { up: number; down: number }> = {};
  for (const sections of Object.values(votes))
    for (const [k, v] of Object.entries(sections)) {
      const t = (out[k] ??= { up: 0, down: 0 });
      t[v === 'up' ? 'up' : 'down']++;
    }
  return out;
}
