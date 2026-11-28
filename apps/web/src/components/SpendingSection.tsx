import { applyTolerance, type ViewCategory } from '@rise/shared/budget';
import { cumulativeSpend, sameDayTotal } from '@rise/shared/reports';
import type { Category } from '@rise/shared/schemas';
import { Link, useNavigate } from 'react-router';
import { series } from '../design/tokens';
import { addMonths, monthName } from '../lib/dates';
import { useSpendingReport } from '../lib/queries';
import { transitionClick } from '../lib/transition';
import { Chart } from './primitives/Chart';
import { MoneyText } from './primitives/MoneyText';
import { NavRow } from './primitives/Rows';
import { Skeleton } from './primitives/Skeleton';

const TOP = 5;
const short = (period: string) => monthName(period, false).slice(0, 3);
const ordinal = (n: number) =>
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

/**
 * T41 "spend vs last month, reports scrolling in". Two answers, in reading order: am I
 * spending faster than last month (the line), on what (the categories). Every comparison is
 * in dollars — no percentages over one month (§7).
 */
export function SpendingSection(props: { month: string; spentCents: number; elapsedDays: number }) {
  const { month, elapsedDays } = props;
  const prevMonth = addMonths(month, -1);
  const report = useSpendingReport(month).data;

  return (
    <section aria-labelledby="spending-h">
      <h2 id="spending-h" className="type-title">
        Spending
      </h2>
      <div className="mt-2 overflow-hidden rounded-card bg-surface p-4 shadow-soft">
        {report ? (
          <PaceAgainstLastMonth
            month={month}
            prevMonth={prevMonth}
            elapsedDays={elapsedDays}
            spentCents={props.spentCents}
            days={report.days}
          />
        ) : (
          <>
            <Skeleton className="h-9 w-40" />
            <Skeleton className="mt-2 h-4 w-64" />
            <Skeleton className="mt-5 h-40 w-full" />
          </>
        )}
      </div>
    </section>
  );
}

/** The same pace chart without the card, stretching to fill whatever height it is given. */
export function SpendingPanel(props: { month: string; spentCents: number; elapsedDays: number }) {
  const report = useSpendingReport(props.month).data;
  if (!report) return <Skeleton className="min-h-24 flex-1" />;
  return (
    <PaceAgainstLastMonth
      month={props.month}
      prevMonth={addMonths(props.month, -1)}
      elapsedDays={props.elapsedDays}
      spentCents={props.spentCents}
      days={report.days}
      fill
    />
  );
}

function PaceAgainstLastMonth(props: {
  fill?: boolean;
  month: string;
  prevMonth: string;
  elapsedDays: number;
  spentCents: number;
  days: { date: string; cents: number }[];
}) {
  const { month, prevMonth, elapsedDays, fill = false } = props;
  const current = cumulativeSpend(month, props.days, elapsedDays);
  const previous = cumulativeSpend(prevMonth, props.days);
  const slots = Math.max(current.length, previous.length, 28);
  const byNow = sameDayTotal(previous, elapsedDays);
  const delta = props.spentCents - byNow;
  const hasPrevious = previous.some((c) => c !== 0);
  const name = monthName(month, false);
  const prevName = monthName(prevMonth, false);

  return (
    <div className={fill ? 'flex min-h-0 flex-1 flex-col' : undefined}>
      <div className={fill ? 'flex items-end justify-between gap-3' : undefined}>
        <p className="money-lg">
          <MoneyText cents={props.spentCents} whole />
        </p>
        <p className={fill ? 'text-right type-caption text-ink-muted' : 'mt-1 text-ink-muted'}>
          {!hasPrevious ? (
            `Spent so far in ${name}.`
          ) : delta === 0 ? (
            `Level with ${prevName} at this point.`
          ) : (
            <>
              <MoneyText cents={Math.abs(delta)} tone={delta > 0 ? 'over' : 'in'} whole />{' '}
              {delta > 0 ? 'more' : 'less'} than by the {ordinal(elapsedDays)} of {prevName}
            </>
          )}
        </p>
      </div>
      <div className={fill ? 'mt-2 flex min-h-0 flex-1 flex-col' : 'mt-5'}>
        <Chart
          kind="lines"
          fill={fill}
          label={`Running spending total: ${name} against ${prevName}`}
          slots={slots}
          detailed
          xLabels={['1', ordinal(Math.ceil(slots / 2)), ordinal(slots)]}
          lines={[
            { label: prevName, values: previous, color: series[1] as string },
            { label: name, values: current, color: series[0] as string, live: true },
          ]}
        />
      </div>
      <ul
        className={`mt-3 flex-wrap gap-x-6 gap-y-1 type-caption text-ink-muted ${fill ? 'hidden' : 'flex'}`}
      >
        <Legend color={series[0]} label={name} />
        <Legend color={series[1]} label={prevName}>
          <span>
            <MoneyText cents={previous.at(-1) ?? 0} tone="muted" whole /> all month
          </span>
        </Legend>
      </ul>
    </div>
  );
}

function Legend(props: { color: string; label: string; children?: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      <span aria-hidden className="h-0.5 w-4 rounded-full" style={{ background: props.color }} />
      <span className="font-medium text-ink">{props.label}</span>
      {props.children}
    </li>
  );
}

/** The biggest categories this month, each against itself last month. */
export function WhereItWent(props: {
  month: string;
  categories: ViewCategory[];
  lastCategories: ViewCategory[] | undefined;
  names: Category[] | undefined;
}) {
  const prevMonth = addMonths(props.month, -1);
  // Before the early return: a hook after it is skipped on an empty month, and React throws
  // when the next render (spending arrives) calls one more hook than the last.
  const navigate = useNavigate();
  const spent = props.categories
    .filter((c) => c.groupKind === 'expense' && c.spentCents > 0)
    .sort((a, b) => b.spentCents - a.spentCents);
  if (spent.length === 0) return null;
  const top = spent.slice(0, TOP);
  const max = top[0]?.spentCents ?? 1;
  const lastBy = new Map((props.lastCategories ?? []).map((c) => [c.categoryId, c.spentCents]));
  const cat = (id: string) => props.names?.find((c) => c.id === id);
  const rest = spent.length - top.length;

  return (
    <section aria-labelledby="where-h">
      <h2 id="where-h" className="type-title">
        Where it went
      </h2>
      <ul className="mt-2 overflow-hidden rounded-card bg-surface px-4 shadow-soft">
        {top.map((c) => {
          const info = cat(c.categoryId);
          const was = lastBy.get(c.categoryId);
          const to = `/budget/${c.categoryId}?from=${encodeURIComponent('Dashboard|/')}`;
          return (
            <li key={c.categoryId} className="border-b border-hairline">
              <Link
                to={to}
                onClick={transitionClick(navigate, to)}
                className="block py-3 active:bg-sage-100"
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-2">
                    {info?.emoji && (
                      <span aria-hidden className="leading-none">
                        {info.emoji}
                      </span>
                    )}
                    <span className="truncate">{info?.name ?? 'Category'}</span>
                  </span>
                  <MoneyText
                    cents={c.spentCents}
                    tone={applyTolerance(c).remainingCents < 0 ? 'over' : 'ink'}
                    className="font-semibold"
                    whole
                  />
                </span>
                <span className="mt-2 flex items-center gap-3">
                  <span className="h-1 flex-1 overflow-hidden rounded-full bg-sage-100">
                    <span
                      className={`block h-full rounded-full ${applyTolerance(c).remainingCents < 0 ? 'bg-clay' : 'bg-sage-600'}`}
                      style={{ width: `${Math.max(2, (c.spentCents / max) * 100)}%` }}
                    />
                  </span>
                  <span className="w-24 shrink-0 text-right type-caption text-ink-faint">
                    {was === undefined || was === 0 ? (
                      `none in ${short(prevMonth)}`
                    ) : (
                      <>
                        {short(prevMonth)} <MoneyText cents={was} tone="muted" whole />
                      </>
                    )}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <NavRow
        to="/budget"
        label={
          rest > 0 ? `${rest} more ${rest === 1 ? 'category' : 'categories'}` : 'Open the budget'
        }
      />
    </section>
  );
}
