import {
  BENCHMARKS,
  BENCHMARK_LABEL,
  SAVINGS_BENCHMARK,
  benchmarkGroupOf,
  formatPct,
  type BenchmarkGroup,
  type BriefBlock,
  type MonthlyReport,
  type ReportData,
  type ReportNarrative,
  type ReportSection,
} from '@rise/shared/report';
import { useContext, useState, type ReactNode } from 'react';
import { monthName } from '../lib/dates';
import { formatCents } from '../lib/money';
import { MonthlyReportBody } from './MonthlyReportBody';
import { Icon } from './primitives/Icon';
import { isDemo, maskText, PCT_MASK } from '../lib/demo';
import { MoneyText } from './primitives/MoneyText';
import { Sheet } from './primitives/Sheet';
import {
  DeltaBars,
  DriftNote,
  LifeNote,
  RunReport,
  Thumbs,
  VotingContext,
  pct,
  type ReportControls,
  type ReportVoting,
} from './reportParts';

/**
 * The Monthly Brief as a newsletter (SPEC §12.6): a small tag, a short headline, a lead, then
 * points that open with a fixed label, one visual per section and thumbs under each. Drawn from
 * the written narrative; the figures never come from the model, only the sentences do.
 */
export function BriefNewsletter({
  report,
  narrative: n,
  controls,
  voting,
}: {
  report: MonthlyReport;
  narrative: ReportNarrative;
  controls?: ReportControls | undefined;
  voting?: ReportVoting | undefined;
}) {
  const d = report.data;
  const month = report.month;
  const [info, setInfo] = useState(false);
  const closing = n.calendar.length > 0;
  return (
    <VotingContext.Provider value={voting ?? null}>
      <div className="mt-4 space-y-4" data-testid="monthly-report">
        <header className="relative rounded-card bg-banner p-5 text-banner-ink">
          <p className="type-label text-banner-gold">Monthly Brief · {monthName(month, true)}</p>
          <p className="mt-1 font-serif text-3xl font-bold leading-tight">The Brief</p>
          <button
            type="button"
            aria-label="How this brief was made"
            onClick={() => setInfo(true)}
            className="absolute right-1 top-1 flex size-11 items-center justify-center text-banner-gold"
          >
            <Icon name="info" size={20} />
          </button>
        </header>
        <Sheet open={info} title="Run report" onClose={() => setInfo(false)}>
          <RunReport report={report} controls={controls} />
        </Sheet>

        {d.drift && (
          <DriftNote
            drift={d.drift}
            month={month}
            {...(controls?.keySet ? { onRun: controls.onWrite, running: controls.writing } : {})}
          />
        )}

        <Section tag="The story" block={n.story} section="story" testId="report-summary">
          <Tiles d={d} />
        </Section>

        {n.saving.lead && d.savings && d.savings.rateBp !== null && (
          <Section tag="Saving" block={n.saving} section="savings">
            <SavingRail d={d} />
          </Section>
        )}
        {n.saving.lead && !(d.savings && d.savings.rateBp !== null) && (
          <Section tag="Saving" block={n.saving} section="savings" />
        )}

        {n.spending.lead && (
          <Section tag="Spending" block={n.spending} section="spending">
            {(d.movers.up.length > 0 || d.movers.down.length > 0) && (
              <div className="rounded-card border border-hairline p-4">
                <h3 className="type-label text-ink-muted">Biggest movers vs last month</h3>
                <div className="mt-3">
                  <DeltaBars rows={[...d.movers.up, ...d.movers.down]} sparse={d.prevSparse} />
                </div>
              </div>
            )}
          </Section>
        )}

        {n.peers.lead && (
          <Section tag="Peers" block={n.peers} section="peers">
            <PeerTable d={d} peerGroup={n.peerGroup} />
          </Section>
        )}

        {n.prices.lead && (
          <Section tag="Prices" block={n.prices} section="prices">
            <PriceTiles d={d} />
          </Section>
        )}

        {n.quickHits.length > 0 && (
          <section className="rounded-card bg-surface p-5 shadow-soft" data-testid="report-hits">
            <p className="type-label text-gold-text">Quick hits</p>
            <h2 className="mt-1 font-serif text-2xl font-bold leading-tight">
              The rest of the month
            </h2>
            <ul className="mt-3 space-y-3">
              {n.quickHits.map((h) => (
                <li key={h.lead} className="relative pl-4 type-body">
                  <span
                    aria-hidden
                    className="absolute left-0 top-2.5 size-1.5 rounded-full bg-gold"
                  />
                  <b className="font-semibold text-sage-700">{h.lead}.</b> <Rich text={h.text} />
                </li>
              ))}
            </ul>
            <ThumbsRow section="quickHits" />
          </section>
        )}

        {closing && (
          <section className="rounded-card bg-surface p-5 shadow-soft" data-testid="report-ahead">
            {n.calendar.length > 0 && (
              <>
                <p className="type-label text-gold-text">Calendar</p>
                <h2 className="mt-1 font-serif text-2xl font-bold leading-tight">
                  {monthAhead(month)}, in dates
                </h2>
                <ul className="mt-3 divide-y divide-hairline overflow-hidden rounded-card border border-hairline">
                  {n.calendar.map((c) => (
                    <li key={c.when + c.text} className="grid grid-cols-[4.5rem_1fr] gap-3 p-3">
                      <b className="type-body font-semibold text-gold-text">{c.when}</b>
                      <span className="type-body">
                        <Rich text={c.text} />
                      </span>
                    </li>
                  ))}
                </ul>
                <ThumbsRow section="lookAhead" />
              </>
            )}
          </section>
        )}

        {n.followUp && (
          <section className="rounded-card bg-surface p-5 shadow-soft" data-testid="report-since">
            <p className="type-label text-gold-text">Since last month</p>
            <p className="mt-2 type-body">
              <Rich text={n.followUp} />
            </p>
            <ThumbsRow section="followUp" />
          </section>
        )}

        {controls?.lifeNote && <LifeNote note={controls.lifeNote} />}

        <details className="rounded-card bg-surface p-4 shadow-soft">
          <summary className="min-h-11 cursor-pointer type-body font-semibold">
            All the figures
          </summary>
          <MonthlyReportBody
            bare
            report={{
              ...report,
              narrative: null,
              data: { ...d, drift: null, sources: [] },
            }}
          />
        </details>
      </div>
    </VotingContext.Provider>
  );
}

/** Next month's name, for the calendar's headline ("December"). */
function monthAhead(month: string): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return monthName(m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`, false);
}

const FIGURE = /(-?\$[\d,]+(?:\.\d+)?|\$•••|•••%|-?\d+(?:\.\d+)?%|\d+°F)/g;

/** Text with its dollar, percent and temperature figures set in bold tabular numerals. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {maskText(text)
        .split(FIGURE)
        .map((part, i) =>
          i % 2 === 1 ? (
            <b key={i} className="money font-semibold">
              {part}
            </b>
          ) : (
            part
          ),
        )}
    </>
  );
}

/** "Was this useful?" with the thumbs; nothing in a static render. */
function ThumbsRow({ section }: { section: ReportSection }) {
  const v = useContext(VotingContext);
  if (!v) return null;
  return (
    <div className="mt-2 flex items-center justify-end gap-1 type-caption text-ink-muted">
      <span>Was this useful?</span>
      <Thumbs section={section} />
    </div>
  );
}

/** One newsletter section: tag, headline, lead, the visual, labelled points, aside, thumbs. */
function Section({
  tag,
  block,
  section,
  testId,
  children,
}: {
  tag: string;
  block: BriefBlock;
  section: ReportSection;
  testId?: string;
  children?: ReactNode;
}) {
  return (
    <section className="rounded-card bg-surface p-5 shadow-soft" data-testid={testId}>
      <p className="type-label text-gold-text">{tag}</p>
      {block.title && (
        <h2 className="mt-1 text-balance font-serif text-2xl font-bold leading-tight">
          {block.title}
        </h2>
      )}
      <p className="mt-3 text-[17px] leading-relaxed">
        <Rich text={block.lead} />
      </p>
      {children}
      {block.points.map((p) => (
        <p key={p.label} className="mt-3 type-body">
          <b className="font-semibold text-sage-700">{p.label}</b> <Rich text={p.text} />
        </p>
      ))}
      {block.aside && (
        <p className="mt-3 rounded-input bg-sage-100 px-3 py-2 type-body">{block.aside}</p>
      )}
      <ThumbsRow section={section} />
    </section>
  );
}

/** The month at a glance: income, spending (debt payments included, as on the Budget page),
 * what was saved, net worth. The tiles are not meant to sum: retirement and the match come out
 * before the paycheck. */
function Tiles({ d }: { d: ReportData }) {
  const hasSplit = Object.values(d.split).some((v) => v !== 0);
  const tiles: { label: string; cents: number; sign?: boolean; note?: string }[] = [
    { label: 'Income', cents: d.cash.incomeCents },
    {
      label: 'Spending',
      cents: hasSplit ? d.split.spendingCents + d.split.debtPaymentCents : d.cash.spentCents,
    },
  ];
  if (d.savings && d.savings.totalCents !== 0)
    tiles.push({
      label: 'Saved',
      cents: d.savings.totalCents,
      note:
        d.savings.savingsCents < 0
          ? `Savings accounts drew down ${formatCents(-d.savings.savingsCents, { whole: true })}; includes retirement and employer match`
          : 'Includes retirement and employer match',
    });
  if (d.netWorth.startCents !== 0 || d.netWorth.endCents !== 0)
    tiles.push({ label: 'Net worth', cents: d.netWorth.changeCents, sign: true });
  return (
    <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
      {tiles.map((t) => (
        <div key={t.label} className="rounded-card border border-hairline p-3">
          <dt className="type-caption text-ink-muted">{t.label}</dt>
          <dd className="mt-0.5 font-serif text-xl font-bold">
            <MoneyText cents={t.cents} whole {...(t.sign ? { sign: 'always' as const } : {})} />
          </dd>
          {t.note && <p className="mt-1 type-caption text-ink-muted">{t.note}</p>}
        </div>
      ))}
    </dl>
  );
}

/** The savings rate on one rail, with the owner's goal and the U.S. average marked on it. */
function SavingRail({ d }: { d: ReportData }) {
  const rate = Math.max(0, d.savings?.rateBp ?? 0);
  const goal = SAVINGS_BENCHMARK.goalBp;
  const us = d.outside?.savingsRate?.bp ?? SAVINGS_BENCHMARK.usAverageBp;
  const scale = Math.max(2_500, Math.ceil((Math.max(rate, goal, us) * 1.2) / 500) * 500);
  const at = (bp: number) => `${Math.min(100, (bp / scale) * 100)}%`;
  return (
    <div className="mt-4 rounded-card border border-hairline p-4">
      <h3 className="type-label text-ink-muted">Savings rate</h3>
      <div
        className="relative mb-9 mt-8 h-3.5 rounded-full bg-sage-100"
        role="img"
        aria-label={`Savings rate ${pct(rate)}, goal ${formatPct(goal)}, U.S. average ${formatPct(us)}`}
      >
        <span
          className="absolute inset-y-0 left-0 rounded-full bg-sage-600"
          style={{ width: at(rate) }}
        />
        <Mark left={at(us)} label={`U.S. avg ${formatPct(us)}`} above />
        <Mark left={at(goal)} label={`Goal ${formatPct(goal)}`} />
      </div>
      <p className="type-caption text-ink-muted">
        Bar is you at <span className="money">{pct(rate)}</span>
        {d.savings?.avgRateBp != null && (
          <>
            ; your 3-month average is <span className="money">{pct(d.savings.avgRateBp)}</span>
          </>
        )}
        . Scale runs 0% to {formatPct(scale)}.
      </p>
    </div>
  );
}

function Mark({ left, label, above = false }: { left: string; label: string; above?: boolean }) {
  return (
    <span aria-hidden className="absolute -inset-y-2 w-0.5 bg-gold" style={{ left }}>
      <span
        className={`absolute -translate-x-1/2 whitespace-nowrap type-caption text-ink-muted ${
          above ? '-top-5' : 'top-[34px]'
        }`}
      >
        {label}
      </span>
    </span>
  );
}

const PEER_ROWS: {
  group: BenchmarkGroup;
  key: 'groceriesCents' | 'diningOutCents' | 'housingCents' | 'transportationCents';
}[] = [
  { group: 'food-home', key: 'groceriesCents' },
  { group: 'food-away', key: 'diningOutCents' },
  { group: 'housing', key: 'housingCents' },
  { group: 'transportation', key: 'transportationCents' },
];

/** The household against the peer group the brief chose and all U.S. households, per month. */
function PeerTable({ d, peerGroup }: { d: ReportData; peerGroup: string }) {
  const peer = peerGroup ? d.outside?.peers.find((p) => p.name === peerGroup) : undefined;
  const mine = new Map<BenchmarkGroup, number>();
  for (const c of d.categories) {
    const g = benchmarkGroupOf(c.name);
    if (g) mine.set(g, (mine.get(g) ?? 0) + c.cents);
  }
  // The survey counts a mortgage's interest, taxes and insurance as housing but not the principal
  // paid down, so that part of the payment is left out of the household's housing line.
  const principal = d.plans?.mortgage?.principalThisMonthCents ?? 0;
  const noPrincipal = Math.min(principal, mine.get('housing') ?? 0);
  if (noPrincipal > 0) mine.set('housing', (mine.get('housing') ?? 0) - noPrincipal);
  const rows = PEER_ROWS.flatMap((r) => {
    const you = mine.get(r.group) ?? 0;
    const theirs = peer?.[r.key] ?? null;
    return you > 0 && (theirs !== null || !peer)
      ? [
          {
            label: BENCHMARK_LABEL[r.group],
            you,
            peer: theirs,
            us: BENCHMARKS.all.monthlyCents[r.group],
          },
        ]
      : [];
  });
  if (rows.length === 0) return null;
  const cell = (cents: number | null) =>
    cents === null ? <span className="text-ink-faint">–</span> : <MoneyText cents={cents} whole />;
  return (
    <div className="mt-4 rounded-card border border-hairline p-4">
      <h3 className="type-label text-ink-muted">Monthly, by comparison</h3>
      <table className="mt-3 w-full type-body">
        <thead>
          <tr className="type-caption text-ink-muted">
            <th scope="col" className="pb-2 text-left font-normal" />
            <th scope="col" className="pb-2 text-right font-normal">
              You
            </th>
            {peer && (
              <th scope="col" className="pb-2 text-right font-normal">
                Peers
              </th>
            )}
            <th scope="col" className="pb-2 text-right font-normal">
              U.S.
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-hairline">
              <th scope="row" className="py-2 text-left font-normal">
                {r.label}
              </th>
              <td className="py-2 text-right font-semibold">{cell(r.you)}</td>
              {peer && <td className="py-2 text-right">{cell(r.peer)}</td>}
              <td className="py-2 text-right text-ink-muted">{cell(r.us)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 type-caption text-ink-muted">
        {peer ? `Peers: ${peer.name}. ` : ''}
        Survey averages per household, BLS Consumer Expenditure Survey{' '}
        {peer ? peer.year : d.benchmarks.year}, divided by 12. Your own figures are this month's
        categories{noPrincipal > 0 ? ', with mortgage principal left out of Housing' : ''}.
      </p>
    </div>
  );
}

const signed = (bp: number) =>
  isDemo() ? PCT_MASK : `${bp >= 0 ? '+' : '−'}${(Math.abs(bp) / 100).toFixed(1)}%`;

/** Three tiles of outside price readings, each with the month it is as of. */
function PriceTiles({ d }: { d: ReportData }) {
  const o = d.outside;
  const tiles: { label: string; value: string; sub: string; over?: boolean }[] = [];
  for (const p of [...(o?.regionalPrices ?? []), ...(o?.prices ?? [])].slice(0, 2))
    if (p.yoyBp !== null)
      tiles.push({
        label: `${p.label}, year over year`,
        value: signed(p.yoyBp),
        sub: `as of ${monthName(p.asOf.slice(0, 7), true)}`,
        over: p.yoyBp > 0,
      });
  if (d.gas)
    tiles.push({
      label: `${d.gas.region} regular gas`,
      value: formatCents(d.gas.monthCents),
      sub: 'per gallon, monthly average',
    });
  if (tiles.length === 0) return null;
  return (
    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
      {tiles.map((t) => (
        <div key={t.label} className="rounded-card border border-hairline p-3">
          <p className="type-caption text-ink-muted">{t.label}</p>
          <p className={`mt-0.5 font-serif text-xl font-bold money ${t.over ? 'text-clay' : ''}`}>
            {t.value}
          </p>
          <p className="type-caption text-ink-muted">{t.sub}</p>
        </div>
      ))}
    </div>
  );
}
