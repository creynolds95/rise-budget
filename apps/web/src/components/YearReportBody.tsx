import type { YearData, YearNarrative } from '@rise/shared/report';
import { formatPct } from '@rise/shared/report';
import { monthName } from '../lib/dates';
import { Card } from './MonthlyReportBody';
import { MoneyText } from './primitives/MoneyText';

const short = (period: string) => monthName(period, false).slice(0, 3);

/**
 * The Year in Review: the December brief's calendar-year recap. Same cards as the monthly
 * brief; every figure is drawn from the computed `YearData`, so a year without written lines
 * still shows everything, and a part with nothing to show is left out. Pure rendering.
 */
export function YearReportBody({
  year,
  n,
}: {
  year: YearData;
  n: YearNarrative | null | undefined;
}) {
  const ex = year.extremes;
  const hasExtremes = ex.bestRate || ex.lowestSpend;
  const movers = [...year.movers.up, ...year.movers.down];
  const tiles: { label: string; cents: number; sub?: string; tone: 'in' | 'over' | 'ink' }[] = [];
  if (year.netWorth)
    tiles.push({ label: 'Net worth', cents: year.netWorth.changeCents, tone: 'ink' });
  if (year.setAsideCents !== null)
    tiles.push({ label: 'Set aside', cents: year.setAsideCents, tone: 'in' });
  tiles.push({ label: 'Spending', cents: year.spentCents, tone: 'ink' });
  const loansPaid = year.loans.reduce((n2, l) => n2 + l.paidCents, 0);
  if (loansPaid > 0) tiles.push({ label: 'Loans paid down', cents: loansPaid, tone: 'in' });

  return (
    <div className="mt-4 space-y-4" data-testid="year-report">
      <section className="rounded-card bg-surface p-4 shadow-soft">
        <p className="type-label text-ink-muted">{year.year} in review</p>
        {n?.summary && (
          <p className="mt-2 type-body font-semibold" data-testid="year-summary">
            {n.summary}
          </p>
        )}
        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {tiles.map((t) => (
            <div key={t.label}>
              <dt className="type-caption text-ink-muted">{t.label}</dt>
              <dd className="type-title">
                <MoneyText
                  cents={t.cents}
                  tone={t.tone}
                  whole
                  {...(t.label === 'Net worth' ? { sign: 'always' as const } : {})}
                />
              </dd>
              {t.label === 'Spending' && year.prevSpentCents !== null && (
                <dd className="type-caption text-ink-muted">
                  Last year <MoneyText cents={year.prevSpentCents} whole />
                </dd>
              )}
            </div>
          ))}
        </dl>
        {year.rateBp !== null && (
          <p className="mt-3 type-caption text-ink-muted">
            Savings rate for the year: <span className="money">{formatPct(year.rateBp)}</span>
          </p>
        )}
      </section>

      {year.netWorth && (
        <Card title={`Net worth, month by month`} text={n?.netWorth}>
          <NetWorthLine start={year.netWorth.startCents} trend={year.netWorth.trendCents} />
          <p className="mt-2 type-caption text-ink-muted">
            Up in {year.netWorth.upMonths} of {year.netWorth.ofMonths} months. Same accounts all
            year, so a new account is not a gain.
          </p>
        </Card>
      )}

      {hasExtremes && (
        <Card title="Best and worst months" text={n?.months}>
          <RateBars months={year.months} />
          <dl className="mt-3 grid grid-cols-2 gap-2 type-caption">
            {ex.bestRate && ex.bestRate.rateBp !== null && (
              <Extreme
                label="Best savings month"
                value={`${short(ex.bestRate.period)}, ${formatPct(ex.bestRate.rateBp)}`}
              />
            )}
            {ex.worstRate && ex.worstRate.rateBp !== null && (
              <Extreme
                label="Lowest savings month"
                value={`${short(ex.worstRate.period)}, ${formatPct(ex.worstRate.rateBp)}`}
              />
            )}
            {ex.lowestSpend && (
              <Extreme
                label="Spent least"
                value={`${short(ex.lowestSpend.period)}`}
                cents={ex.lowestSpend.spentCents}
              />
            )}
            {ex.highestSpend && (
              <Extreme
                label="Spent most"
                value={`${short(ex.highestSpend.period)}`}
                cents={ex.highestSpend.spentCents}
              />
            )}
          </dl>
        </Card>
      )}

      {movers.length > 0 && (
        <Card title="Biggest movers against last year" text={n?.movers}>
          <MoverBars rows={movers} />
        </Card>
      )}

      {(year.loans.length > 0 || year.retirement) && (
        <Card title="Loans and retirement" text={n?.loansRetirement}>
          <ul className="space-y-2">
            {year.loans.map((l) => (
              <li key={l.label} className="flex items-baseline justify-between gap-3 type-body">
                <span>{l.label} paid down</span>
                <MoneyText cents={l.paidCents} whole />
              </li>
            ))}
            {year.retirement && (
              <li className="flex items-baseline justify-between gap-3 type-body">
                <span>Retirement deposits{year.retirement.estimated ? ' (approx.)' : ''}</span>
                <MoneyText cents={year.retirement.contributedCents} whole />
              </li>
            )}
          </ul>
        </Card>
      )}

      {n?.goals && (
        <Card title="Going into next year" text={n.goals}>
          {null}
        </Card>
      )}
    </div>
  );
}

function Extreme({ label, value, cents }: { label: string; value: string; cents?: number }) {
  return (
    <div className="rounded-input bg-sage-100 p-2">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="type-body">
        {value}
        {cents !== undefined && (
          <>
            {', '}
            <MoneyText cents={cents} whole />
          </>
        )}
      </dd>
    </div>
  );
}

/** Month-end net worth as a line, with the start of the year as its first point. */
function NetWorthLine({ start, trend }: { start: number; trend: readonly number[] }) {
  const pts = [start, ...trend];
  const lo = Math.min(...pts);
  const hi = Math.max(...pts);
  const span = Math.max(hi - lo, 1);
  const W = 300;
  const H = 80;
  const xy = pts.map((v, i) => [(i / (pts.length - 1)) * W, H - 6 - ((v - lo) / span) * (H - 12)]);
  const last = xy[xy.length - 1] as number[];
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-20 w-full"
      role="img"
      aria-label="Net worth at each month end"
    >
      <polyline
        points={xy.map((p) => p.join(',')).join(' ')}
        fill="none"
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
        className="stroke-sage-600"
      />
      <circle cx={last[0]} cy={last[1]} r={3.5} className="fill-gold" />
    </svg>
  );
}

/** One bar per month for the savings rate; months with no rate are left empty. */
function RateBars({ months }: { months: YearData['months'] }) {
  const rates = months.map((m) => m.rateBp);
  const max = Math.max(1, ...rates.map((r) => Math.max(r ?? 0, 0)));
  return (
    <div>
      <ul className="flex h-20 items-end gap-1" aria-label="Savings rate by month">
        {months.map((m) => {
          const r = m.rateBp;
          return (
            <li key={m.period} className="flex h-full flex-1 flex-col justify-end">
              {r !== null && (
                <span
                  className={`block rounded-sm ${r < 0 ? 'bg-clay' : 'bg-sage-600'}`}
                  style={{ height: `${Math.max((Math.max(r, 0) / max) * 100, 4)}%` }}
                  title={`${short(m.period)} ${formatPct(r)}`}
                />
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-1 flex justify-between type-caption text-ink-muted">
        <span>Jan</span>
        <span>Dec</span>
      </div>
    </div>
  );
}

/** Right of the line is more spending than last year, left is less. */
function MoverBars({ rows }: { rows: YearData['movers']['up'] }) {
  const sorted = [...rows].sort((a, b) => Math.abs(b.deltaCents) - Math.abs(a.deltaCents));
  const max = Math.max(1, ...sorted.map((r) => Math.abs(r.deltaCents)));
  return (
    <ul className="space-y-3">
      {sorted.map((r) => {
        const up = r.deltaCents > 0;
        const w = (Math.abs(r.deltaCents) / max) * 50;
        return (
          <li key={r.name}>
            <div className="flex items-baseline justify-between gap-3 type-body">
              <span className="truncate">
                {r.name}
                {r.kind === 'new' ? ' (new)' : r.kind === 'gone' ? ' (none this year)' : ''}
              </span>
              <MoneyText cents={r.deltaCents} sign="always" whole tone={up ? 'over' : 'in'} />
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
  );
}
