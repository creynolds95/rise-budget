import {
  fallbackHeadlines,
  type MonthlyReport,
  type ReportBenchmarkRow,
  type ReportCategory,
  type ReportData,
  type ReportNarrative,
  type ReportSection,
  formatPct,
  SAVINGS_BENCHMARK,
} from '@rise/shared/report';
import { createContext, useContext, type ReactNode } from 'react';
import { formatCents } from '../lib/money';
import { monthName } from '../lib/dates';
import { FillBar } from './primitives/FillBar';
import { MoneyText } from './primitives/MoneyText';

export interface ReportControls {
  keySet: boolean;
  writing: boolean;
  failed: boolean;
  onWrite: () => void;
  /** A fact from this report the owner can keep for later months; null when there is none. */
  lifeNote: { text: string; pending: boolean; onKeep: () => void; onDismiss: () => void } | null;
}

/** Thumbs per section: the vote now, and a change (tapping the same thumb again clears it). */
export interface ReportVoting {
  votes: Partial<Record<ReportSection, 'up' | 'down'>>;
  onVote: (section: ReportSection, vote: 'up' | 'down' | null) => void;
  pending: boolean;
}
const VotingContext = createContext<ReportVoting | null>(null);

/**
 * The monthly report (SPEC §12.6): headline tiles first, then one visual per question, each
 * with at most a couple of sentences. Every number is drawn from the computed figures, so the
 * report is complete without a written summary; the summary only adds the sentences. Pure
 * rendering: the app wraps it in queries, the sample-render script in static data.
 */
export function MonthlyReportBody({
  report,
  controls,
  voting,
}: {
  report: MonthlyReport;
  /** Absent in a static render: no thumbs. */
  voting?: ReportVoting | undefined;
  /** Absent when there is no key (or in a static render): no buttons. */
  controls?: ReportControls | undefined;
}) {
  const month = report.month;
  const d = report.data;
  const n = report.narrative;
  // The written summary when there is one, else a few plain lines from the figures.
  // A summary the number check emptied falls back to the same plain lines as no summary at all:
  // the top of the page is never blank.
  const lines = n?.summary
    ? [n.summary]
    : fallbackHeadlines(d, (c) => formatCents(c, { whole: true }));
  const empty = d.cash.incomeCents === 0 && d.cash.spentCents === 0;

  return (
    <VotingContext.Provider value={voting ?? null}>
      <div className="mt-4 space-y-4" data-testid="monthly-report">
        {d.drift && (
          <DriftNote
            drift={d.drift}
            month={month}
            {...(controls?.keySet ? { onRun: controls.onWrite, running: controls.writing } : {})}
          />
        )}
        <Headline d={d} n={n} lines={lines} />
        {n?.followUp && (
          <Card title="Since last month" text={n.followUp} section="followUp">
            {null}
          </Card>
        )}
        {empty ? (
          <p className="type-body text-ink-muted">Nothing recorded for {monthName(month, true)}.</p>
        ) : (
          <>
            {d.categories.length > 0 && (
              <Card title="Where the money went">
                <CategoryBars rows={d.categories} />
              </Card>
            )}
            {(d.movers.up.length > 0 || d.movers.down.length > 0) && (
              <Card title="What moved" text={n?.movers} section="movers">
                <DeltaBars rows={[...d.movers.up, ...d.movers.down]} sparse={d.prevSparse} />
              </Card>
            )}
            {d.budget && d.budget.plannedCents > 0 && (
              <Card title="Against the plan" text={n?.budget} section="budget">
                <BudgetBars b={d.budget} />
              </Card>
            )}
            {d.yoy.length > 0 && (
              <Card title="Against a year ago" text={n?.yoy} section="yoy">
                <Yoy rows={d.yoy} />
              </Card>
            )}
            {(d.savings || d.progress) && (
              <Card title="Saving and paying down" text={n?.savings} section="savings">
                <SavingsBlock s={d.savings} p={d.progress} />
              </Card>
            )}
            {(d.netWorth.startCents !== 0 || d.netWorth.endCents !== 0) && (
              <Card title="Net worth" text={n?.netWorth} section="netWorth">
                <Waterfall d={d} />
              </Card>
            )}
            {d.benchmarks.rows.length > 0 && (
              <Card title="Against typical households" text={n?.benchmarks} section="benchmarks">
                <ShareBars rows={d.benchmarks.rows} year={d.benchmarks.year} />
              </Card>
            )}
            {d.goals.length > 0 && (
              <Card title="Goals" text={n?.goals} section="goals">
                <Goals rows={d.goals} />
              </Card>
            )}
            {d.whatsNew.length > 0 && (
              <Card title="What's new" text={n?.whatsNew}>
                <ul className="flex flex-wrap gap-2">
                  {d.whatsNew.map((e) => (
                    <li
                      key={e.date + e.text}
                      className="rounded-full bg-sage-100 px-3 py-1 type-caption text-sage-700"
                    >
                      {e.text}
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </>
        )}

        {n?.lookAhead && (
          <Card title="Next month" text={n.lookAhead} section="lookAhead">
            {null}
          </Card>
        )}

        {controls?.lifeNote && <LifeNote note={controls.lifeNote} />}

        {controls?.keySet && (
          <div className="space-y-2 pt-2">
            <button
              type="button"
              disabled={controls.writing}
              onClick={controls.onWrite}
              className="min-h-11 w-full rounded-input bg-sage-600 type-body font-semibold text-surface disabled:opacity-60"
            >
              {controls.writing ? 'Writing…' : report.narrative ? 'Run again' : 'Write summary'}
            </button>
            {controls.failed && (
              <p role="alert" className="type-caption text-clay-text">
                The summary could not be written. Try again.
              </p>
            )}
          </div>
        )}

        {d.sources.length > 0 && <SourcesLine sources={d.sources} />}
      </div>
    </VotingContext.Provider>
  );
}

/**
 * Late postings (card purchases that settle into the month) moved the figures after this was
 * written. The report is left exactly as it was; running it again is the owner's call.
 */
function DriftNote({
  drift,
  month,
  onRun,
  running,
}: {
  drift: NonNullable<ReportData['drift']>;
  month: string;
  onRun?: (() => void) | undefined;
  running?: boolean | undefined;
}) {
  const moved = drift.spentCents !== 0 ? 'Spending' : 'Income';
  const cents = drift.spentCents !== 0 ? drift.spentCents : drift.incomeCents;
  return (
    <section
      className="rounded-card bg-gold-100 p-4 type-body text-ink"
      role="status"
      data-testid="report-drift"
    >
      <p>
        Figures changed since this was written: {moved.toLowerCase()} for {monthName(month, false)}{' '}
        is now {formatCents(Math.abs(cents), { whole: true })} {cents > 0 ? 'higher' : 'lower'},
        from late postings. Run again?
      </p>
      {onRun && (
        <button
          type="button"
          disabled={running}
          onClick={onRun}
          className="mt-3 min-h-11 rounded-input bg-sage-600 px-4 type-body font-semibold text-surface disabled:opacity-60"
        >
          {running ? 'Writing…' : 'Run again'}
        </button>
      )}
    </section>
  );
}

/** Where the outside figures came from and how fresh they are; a source that failed says so. */
function SourcesLine({ sources }: { sources: ReportData['sources'] }) {
  return (
    <p className="type-caption text-ink-muted" data-testid="report-sources">
      Sources:{' '}
      {sources
        .map((s) =>
          s.ok
            ? s.asOf
              ? `${s.name}, as of ${monthName(s.asOf.slice(0, 7), true)}`
              : s.name
            : `${s.name}, missing`,
        )
        .join('; ')}
      .
    </p>
  );
}

// ── pieces ──────────────────────────────────────────────────────────────────────

const pct = (bp: number) => `${(bp / 100).toFixed(1)}%`;

export function Card({
  title,
  text,
  section,
  children,
}: {
  title: string;
  text?: string | undefined;
  /** Which written section the thumbs rate; they show only when there is text to rate. */
  section?: ReportSection;
  children: ReactNode;
}) {
  return (
    <section className="rounded-card bg-surface p-4 shadow-soft">
      <h2 className="type-label text-ink-muted">{title}</h2>
      <div className="mt-3">{children}</div>
      {text && (
        <div className="mt-3 flex items-start gap-2">
          <p className="type-body text-ink">{text}</p>
          {section && <Thumbs section={section} />}
        </div>
      )}
    </section>
  );
}

const THUMB_LABEL = { up: 'Helpful', down: 'Not helpful' } as const;

/** Two small thumbs; the chosen one is filled. Tapping it again takes the vote back. */
function Thumbs({ section }: { section: ReportSection }) {
  const v = useContext(VotingContext);
  if (!v) return null;
  const now = v.votes[section];
  return (
    <div role="group" aria-label="Rate this section" className="-my-2 -mr-2 ml-auto flex shrink-0">
      {(['up', 'down'] as const).map((k) => (
        <button
          key={k}
          type="button"
          disabled={v.pending}
          aria-label={THUMB_LABEL[k]}
          aria-pressed={now === k}
          data-testid={`vote-${section}-${k}`}
          onClick={() => v.onVote(section, now === k ? null : k)}
          className={`flex size-11 items-center justify-center rounded-full active:bg-sage-100 ${
            now === k ? 'text-sage-700' : 'text-ink-muted'
          }`}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill={now === k ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
            className={k === 'down' ? 'rotate-180' : ''}
          >
            <path d="M7 11v9H4v-9zM7 11l4-8c1.5 0 2.5 1 2.5 2.5V9h5a2 2 0 0 1 2 2.3l-1 6.5a2 2 0 0 1-2 1.7H7" />
          </svg>
        </button>
      ))}
    </div>
  );
}

const CHIP = {
  good: 'bg-sage-100 text-sage-700',
  note: 'bg-hairline text-ink',
  watch: 'bg-gold-100 text-gold-text',
} as const;

function Headline({ d, n, lines }: { d: ReportData; n: ReportNarrative | null; lines: string[] }) {
  const hasSplit = Object.values(d.split).some((v) => v !== 0);
  const tiles: { label: string; cents: number; tone: 'in' | 'over' | 'ink'; sign?: boolean }[] = [
    { label: 'Income', cents: d.cash.incomeCents, tone: 'in' },
    {
      label: 'Spending',
      cents: hasSplit ? d.split.spendingCents : d.cash.spentCents,
      tone: 'ink',
    },
  ];
  if (d.split.debtPaymentCents > 0)
    tiles.push({ label: 'Debt payments', cents: d.split.debtPaymentCents, tone: 'ink' });
  if (d.savings && d.savings.totalCents !== 0)
    tiles.push({ label: 'Set aside', cents: d.savings.totalCents, tone: 'in' });
  // Net worth is a change over the month: absent when no balances were recorded.
  if (d.netWorth.startCents !== 0 || d.netWorth.endCents !== 0)
    tiles.push({ label: 'Net worth', cents: d.netWorth.changeCents, tone: 'ink', sign: true });
  return (
    <section className="rounded-card bg-surface p-4 shadow-soft">
      {lines.length > 0 && (
        <div className="mb-4 space-y-1.5" data-testid="report-summary">
          {lines.map((h) => (
            <p key={h} className={n?.summary ? 'type-body font-semibold' : 'type-body'}>
              {h}
            </p>
          ))}
          {n?.summary && (
            <div className="flex justify-end">
              <Thumbs section="story" />
            </div>
          )}
        </div>
      )}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label}>
            <dt className="type-caption text-ink-muted">{t.label}</dt>
            <dd className="type-title">
              <MoneyText
                cents={t.cents}
                tone={t.tone}
                whole
                {...(t.sign ? { sign: 'always' as const } : {})}
              />
            </dd>
          </div>
        ))}
      </dl>
      {n && n.chips.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {n.chips.map((c) => (
            <li key={c.text} className={`rounded-full px-3 py-1 type-caption ${CHIP[c.tone]}`}>
              {c.text}
            </li>
          ))}
        </ul>
      )}
      {n?.seasonal && <p className="mt-3 type-caption text-ink-muted">{n.seasonal}</p>}
      {n?.peerGroup && (
        <p className="mt-3 type-caption text-ink-muted" data-testid="report-peer-group">
          Compared with: {n.peerGroup} (survey averages, not matched households).
        </p>
      )}
    </section>
  );
}

/** Spend by category: bar length is this month, the tick is last month. */
function CategoryBars({ rows }: { rows: ReportCategory[] }) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.cents, r.prevCents]));
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.name}>
          <div className="flex items-baseline justify-between gap-3 type-body">
            <span className="truncate">{r.name}</span>
            <MoneyText cents={r.cents} whole />
          </div>
          <div className="relative mt-1 h-2 rounded-full bg-hairline">
            <span
              className="absolute inset-y-0 left-0 rounded-full bg-sage-600"
              style={{ width: `${(Math.max(r.cents, 0) / max) * 100}%` }}
            />
            {r.prevCents > 0 && (
              <span
                aria-hidden
                className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-ink"
                style={{ left: `${(r.prevCents / max) * 100}%` }}
              />
            )}
          </div>
        </li>
      ))}
      <li className="type-caption text-ink-muted">Tick marks last month</li>
    </ul>
  );
}

/** Biggest swings against last month: right of the line is more spending, left is less. */
function DeltaBars({ rows, sparse }: { rows: ReportCategory[]; sparse: boolean }) {
  const sorted = [...rows].sort((a, b) => Math.abs(b.deltaCents) - Math.abs(a.deltaCents));
  const max = Math.max(1, ...sorted.map((r) => Math.abs(r.deltaCents)));
  return (
    <div>
      {sparse && (
        <p className="mb-3 rounded-input bg-gold-100 px-3 py-2 type-caption text-gold-text">
          Last month has far fewer transactions, so these swings are rough.
        </p>
      )}
      <ul className="space-y-3">
        {sorted.map((r) => {
          const up = r.deltaCents > 0;
          const w = (Math.abs(r.deltaCents) / max) * 50;
          return (
            <li key={r.name}>
              <div className="flex items-baseline justify-between gap-3 type-body">
                <span className="truncate">{r.name}</span>
                <span className="flex items-center gap-3">
                  <Sparkline values={r.trend} label={`${r.name}, last months`} />
                  <MoneyText cents={r.deltaCents} sign="always" whole tone={up ? 'over' : 'in'} />
                </span>
              </div>
              <div className="relative mt-1 h-2">
                <span aria-hidden className="absolute inset-y-0 left-1/2 w-px bg-hairline" />
                <span
                  className={`absolute inset-y-0 rounded-full ${up ? 'bg-clay' : 'bg-sage-600'}`}
                  style={up ? { left: '50%', width: `${w}%` } : { right: '50%', width: `${w}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Share of spending against the all-household average: two bars per category. */
function ShareBars({ rows, year }: { rows: ReportBenchmarkRow[]; year: number }) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.youShareBp, r.avgShareBp]));
  return (
    <div>
      <ul className="space-y-4">
        {rows.map((r) => (
          <li key={r.label}>
            <p className="type-body">{r.label}</p>
            {(
              [
                ['You', r.youShareBp, 'bg-sage-600'],
                ['Typical', r.avgShareBp, 'bg-sage-300'],
              ] as const
            ).map(([who, bp, tone]) => (
              <div key={who} className="mt-1 flex items-center gap-2">
                <span className="w-14 shrink-0 type-caption text-ink-muted">{who}</span>
                <div className="h-2 flex-1 rounded-full bg-hairline">
                  <div
                    className={`h-2 rounded-full ${tone}`}
                    style={{ width: `${(bp / max) * 100}%` }}
                  />
                </div>
                <span className="w-12 shrink-0 text-right type-caption money">{pct(bp)}</span>
              </div>
            ))}
          </li>
        ))}
      </ul>
      <p className="mt-3 type-caption text-ink-muted">
        Share of spending. U.S. households, BLS Consumer Expenditure Survey {year}.
      </p>
    </div>
  );
}

/** Start → what moved it → end. Bars float between running totals; gains sage, losses clay. */
function Waterfall({ d }: { d: ReportData }) {
  const { startCents, endCents, bridge } = d.netWorth;
  // Every step is an account kind, so nothing is left as an unexplained "other"; steps that
  // did nothing are left out.
  const steps = [
    { label: 'Invested', cents: bridge.contributionsCents },
    { label: 'Market', cents: bridge.marketCents },
    { label: 'Loans', cents: bridge.debtPaydownCents },
    { label: 'Savings', cents: bridge.savingsCents },
    { label: 'Cash', cents: bridge.cashCents },
    { label: 'Home etc.', cents: bridge.otherCents },
  ].filter((x) => x.cents !== 0);
  // Running total before each step, to find the vertical extent.
  const bars: { label: string; from: number; to: number; kind: 'total' | 'up' | 'down' }[] = [
    { label: 'Start', from: 0, to: startCents, kind: 'total' },
  ];
  let run = startCents;
  for (const s of steps) {
    bars.push({ label: s.label, from: run, to: run + s.cents, kind: s.cents >= 0 ? 'up' : 'down' });
    run += s.cents;
  }
  bars.push({ label: 'End', from: 0, to: endCents, kind: 'total' });

  // The floor sits just under the lowest running value so small moves stay visible against a
  // large total, instead of vanishing on a zero baseline.
  const values = bars.flatMap((b) => [b.from, b.to]).filter((v) => v !== 0);
  const hi = Math.max(...values);
  const lo = Math.min(...values);
  const pad = Math.max((hi - lo) * 0.25, 1);
  const floor = lo - pad;
  const H = 120;
  const y = (v: number) => H - ((v - floor) / (hi + pad * 0.2 - floor)) * H;
  const W = 300;
  const bw = W / bars.length;

  return (
    <div>
      <svg
        viewBox={`0 0 ${W} ${H + 20}`}
        className="w-full"
        role="img"
        aria-label={`Net worth ${formatCents(startCents, { whole: true })} to ${formatCents(endCents, { whole: true })}`}
      >
        {bars.map((b, i) => {
          const top = y(Math.max(b.from === 0 ? floor : b.from, b.to === 0 ? floor : b.to));
          const bottom = y(Math.min(b.from === 0 ? floor : b.from, b.to === 0 ? floor : b.to));
          const fill =
            b.kind === 'total' ? 'fill-sage-300' : b.kind === 'up' ? 'fill-sage-600' : 'fill-clay';
          return (
            <g key={b.label}>
              <rect
                x={i * bw + bw * 0.15}
                y={top}
                width={bw * 0.7}
                height={Math.max(bottom - top, 2)}
                rx={3}
                className={fill}
              />
              <text
                x={i * bw + bw / 2}
                y={H + 14}
                textAnchor="middle"
                className="fill-ink-muted"
                fontSize={9}
              >
                {b.label}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="mt-1 flex items-baseline justify-between type-caption text-ink-muted">
        <MoneyText cents={startCents} whole tone="muted" className="type-caption" />
        <span aria-hidden>→</span>
        <MoneyText cents={endCents} whole tone="muted" className="type-caption" />
      </p>
      {d.netWorth.trendCents.length >= 3 && (
        <div className="mt-3 flex items-center justify-between type-caption text-ink-muted">
          <span>Last {d.netWorth.trendCents.length} month ends</span>
          <Sparkline values={d.netWorth.trendCents} label="Net worth, recent month ends" />
        </div>
      )}
      <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
        {steps.map((s) => (
          <li key={s.label} className="flex justify-between type-caption">
            <span className="text-ink-muted">{s.label}</span>
            <MoneyText
              cents={s.cents}
              sign="always"
              whole
              tone={s.cents < 0 ? 'over' : 'ink'}
              className="type-caption"
            />
          </li>
        ))}
      </ul>
      {(d.netWorth.sp500Bp !== null || d.netWorth.bondsBp !== null) && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {d.netWorth.sp500Bp !== null && (
            <li className="rounded-full bg-hairline px-3 py-1 type-caption money">
              S&amp;P 500 {d.netWorth.sp500Bp >= 0 ? '+' : ''}
              {pct(d.netWorth.sp500Bp)}
            </li>
          )}
          {d.netWorth.bondsBp !== null && (
            <li className="rounded-full bg-hairline px-3 py-1 type-caption money">
              Bonds {d.netWorth.bondsBp >= 0 ? '+' : ''}
              {pct(d.netWorth.bondsBp)}
            </li>
          )}
          {d.netWorth.investmentGrowthBp !== null && (
            <li className="rounded-full bg-sage-100 px-3 py-1 type-caption text-sage-700 money">
              Your investments {d.netWorth.investmentGrowthBp >= 0 ? '+' : ''}
              {pct(d.netWorth.investmentGrowthBp)}
            </li>
          )}
        </ul>
      )}
      {!d.netWorth.contributionsTracked && (
        <p className="mt-3 type-caption text-ink-muted">
          Deposits into investments aren't recorded, so Market includes them.
        </p>
      )}
    </div>
  );
}

function Goals({ rows }: { rows: ReportData['goals'] }) {
  return (
    <ul className="space-y-4">
      {rows.map((g) => (
        <li key={g.name}>
          <div className="flex items-baseline justify-between gap-3 type-body">
            <span className="truncate">{g.name}</span>
            <span className="type-caption money text-ink-muted">{g.pct}%</span>
          </div>
          <div className="mt-1">
            <FillBar filledCents={g.savedCents} targetCents={g.targetCents} tick={null} />
          </div>
          <div className="mt-1 flex justify-between type-caption text-ink-muted">
            <MoneyText cents={g.savedCents} whole tone="muted" className="type-caption" />
            <MoneyText cents={g.targetCents} whole tone="muted" className="type-caption" />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** A few months of one number as a line, newest on the right. Shape only: no axis. */
function Sparkline({ values, label }: { values: readonly number[]; label: string }) {
  if (values.length < 3) return null;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = Math.max(hi - lo, 1);
  const W = 56;
  const H = 18;
  const pts = values.map((v, i) => [
    (i / (values.length - 1)) * W,
    H - 2 - ((v - lo) / span) * (H - 4),
  ]);
  const last = pts[pts.length - 1] as number[];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-[18px] w-14 shrink-0" role="img" aria-label={label}>
      <polyline
        points={pts.map((p) => p.join(',')).join(' ')}
        fill="none"
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
        className="stroke-sage-600"
      />
      <circle cx={last[0]} cy={last[1]} r={2} className="fill-sage-600" />
    </svg>
  );
}

/** Variable categories against this month's plan. Fixed bills are not compared. */
function BudgetBars({ b }: { b: NonNullable<ReportData['budget']> }) {
  return (
    <div>
      <div className="flex items-baseline justify-between type-body">
        <span>Variable spending</span>
        <span className="money">
          <MoneyText cents={b.spentCents} whole /> of <MoneyText cents={b.plannedCents} whole />
        </span>
      </div>
      <div className="mt-1">
        <FillBar filledCents={b.spentCents} targetCents={b.plannedCents} tick={null} />
      </div>
      {b.over.length > 0 && (
        <ul className="mt-4 space-y-3">
          {b.over.map((o) => (
            <li key={o.name}>
              <div className="flex items-baseline justify-between gap-3 type-body">
                <span className="truncate">{o.name}</span>
                <span className="flex items-baseline gap-2">
                  <MoneyText
                    cents={o.spentCents - o.plannedCents}
                    sign="always"
                    whole
                    tone="over"
                  />
                  <span className="type-caption text-ink-muted">over</span>
                </span>
              </div>
              <div className="mt-1">
                <FillBar filledCents={o.spentCents} targetCents={o.plannedCents} tick={null} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The savings rate with what feeds it, then debt payoff and retirement progress. */
function SavingsBlock({ s, p }: { s: ReportData['savings']; p: ReportData['progress'] }) {
  return (
    <div className="space-y-4">
      {s && s.rateBp !== null && (
        <div>
          <p className="type-title money">
            {pct(s.rateBp)}
            {s.avgRateBp !== null && (
              <span className="ml-2 type-caption text-ink-muted">
                3-month average {pct(s.avgRateBp)}
              </span>
            )}
          </p>
          <p className="mt-1 type-caption text-ink-muted">
            Savings rate: the share of income that went to savings, loan principal and retirement.
            {s.basis === 'categories' && ' Estimated from category names.'}
          </p>
          <div className="mt-3">
            <FillBar
              filledCents={Math.max(0, s.rateBp)}
              targetCents={Math.max(2 * SAVINGS_BENCHMARK.goalBp, s.rateBp)}
              markCents={SAVINGS_BENCHMARK.goalBp}
              tick={null}
              thin
            />
            <p className="mt-2 type-caption text-ink-muted">
              Goal {formatPct(SAVINGS_BENCHMARK.goalBp)} · US average{' '}
              {formatPct(SAVINGS_BENCHMARK.usAverageBp)}
            </p>
          </div>
        </div>
      )}
      {s && (
        <ul className="space-y-1">
          {(
            [
              ['Into savings', s.savingsCents],
              ['Loan principal paid', s.debtPrincipalCents],
              [
                s.retirementEstimated ? 'Retirement (planned)' : 'Retirement deposits',
                s.retirementCents,
              ],
            ] as const
          ).map(([label, cents]) => (
            <li key={label} className="flex justify-between type-body">
              <span className="text-ink-muted">{label}</span>
              <MoneyText cents={cents} whole />
            </li>
          ))}
        </ul>
      )}
      {p && p.debt.length > 0 && (
        <ul className="space-y-1 border-t border-hairline pt-3">
          {p.debt.map((r) => (
            <li key={r.label} className="flex items-baseline justify-between gap-3 type-body">
              <span>{r.label}</span>
              <span className="flex items-baseline gap-2">
                <MoneyText cents={r.paidCents} sign="always" whole tone="in" />
                <span className="type-caption text-ink-muted">
                  of <MoneyText cents={r.owedCents} whole tone="muted" className="type-caption" />{' '}
                  left
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {p && p.retirement.plannedCents > 0 && (
        <div className="border-t border-hairline pt-3">
          <div className="flex justify-between type-body">
            <span>Retirement this month</span>
            <span className="money">
              <MoneyText cents={p.retirement.contributedCents} whole /> of{' '}
              <MoneyText cents={p.retirement.plannedCents} whole />
            </span>
          </div>
          <div className="mt-1">
            <FillBar
              filledCents={p.retirement.contributedCents}
              targetCents={p.retirement.plannedCents}
              tick={null}
            />
          </div>
        </div>
      )}
    </div>
  );
}

const YOY_WORD = { new: 'New', gone: 'Gone', up: 'Up', down: 'Down' } as const;

function Yoy({ rows }: { rows: ReportData['yoy'] }) {
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.name} className="flex items-baseline justify-between gap-3 type-body">
          <span className="truncate">
            {r.name} <span className="type-caption text-ink-muted">{YOY_WORD[r.kind]}</span>
          </span>
          <span className="flex items-baseline gap-2">
            <MoneyText cents={r.lastYearCents} whole tone="muted" className="type-caption" />
            <span aria-hidden className="type-caption text-ink-muted">
              →
            </span>
            <MoneyText cents={r.cents} whole />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A fact the report spotted; kept, it is told to the next months' reports so a change is explained once. */
function LifeNote({ note }: { note: NonNullable<ReportControls['lifeNote']> }) {
  return (
    <section className="rounded-card bg-surface p-4 shadow-soft">
      <h2 className="type-label text-ink-muted">Remember this?</h2>
      <p className="mt-2 type-body">{note.text}</p>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={note.pending}
          onClick={note.onKeep}
          className="min-h-11 flex-1 rounded-input bg-sage-600 type-body font-semibold text-surface disabled:opacity-60"
        >
          Keep for later months
        </button>
        <button
          type="button"
          disabled={note.pending}
          onClick={note.onDismiss}
          className="min-h-11 flex-1 rounded-input bg-hairline type-body disabled:opacity-60"
        >
          Dismiss
        </button>
      </div>
    </section>
  );
}
