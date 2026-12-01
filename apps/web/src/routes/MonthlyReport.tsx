import { useEffect, useState } from 'react';
import { YearReportBody } from '../components/YearReportBody';
import { markReportSeen } from '../lib/reportSeen';
import { MonthlyBrief } from '../components/MonthlyBrief';
import { Skeleton } from '../components/primitives/Skeleton';
import { addMonths, monthName } from '../lib/dates';
import {
  useMe,
  useMonthlyReport,
  useSetMonthlyReport,
  useToday,
  useWriteMonthlySummary,
} from '../lib/queries';

/**
 * The monthly report screen. Only whole months: the current one says when its report arrives
 * (the 1st), with no partial comparisons.
 */
export function MonthlyReportView({ month }: { month: string }) {
  const thisMonth = useToday().slice(0, 7);
  if (month < thisMonth) return <Finished month={month} />;
  return (
    <p className="mt-4 rounded-card bg-surface p-4 type-body text-ink-muted shadow-soft">
      Your {monthName(month, false)} report arrives {monthName(addMonths(month, 1), false)} 1.
    </p>
  );
}

/** The report for a finished `month`, with the key-gated write controls. */
function Finished({ month }: { month: string }) {
  // Looking at it is enough: the Dashboard card for this month goes away.
  useEffect(() => markReportSeen(month), [month]);
  const q = useMonthlyReport(month);
  const write = useWriteMonthlySummary(month);
  const set = useSetMonthlyReport();
  const [view, setView] = useState<'year' | 'month'>('year');
  const me = useMe().data;
  if (!q.data) return <Skeleton className="mt-4 h-64 w-full" />;
  const { report, keySet, lifeNotes } = q.data;
  const votes = me?.settings.monthlyReport.votes ?? {};
  const mine = votes[month] ?? {};
  const proposed = report.narrative?.lifeNote ?? '';
  // A note is offered once per month: kept or dismissed, it is not offered again.
  const decide = (status: 'kept' | 'dismissed') =>
    set.mutate({
      lifeNotes: [
        ...lifeNotes.filter((n) => n.month !== month),
        { month, text: proposed, status },
      ].slice(-12),
    });
  const year = report.data.year;
  if (year && view === 'year')
    return (
      <>
        <ViewSwitch view={view} onChange={setView} month={month} />
        <YearReportBody year={year} n={report.narrative?.year} />
        {keySet && (
          <button
            type="button"
            disabled={write.isPending}
            onClick={() => write.mutate(month)}
            className="mt-6 min-h-11 w-full rounded-input bg-sage-600 type-body font-semibold text-surface disabled:opacity-60"
          >
            {write.isPending ? 'Writing…' : 'Run again'}
          </button>
        )}
        {write.isError && (
          <p role="alert" className="mt-2 type-caption text-clay-text">
            {write.error instanceof Error
              ? write.error.message
              : 'The summary could not be written. Try again.'}
          </p>
        )}
      </>
    );
  const body = (
    <MonthlyBrief
      report={report}
      voting={{
        votes: mine,
        pending: set.isPending,
        onVote: (section, vote) => {
          const next = Object.fromEntries(Object.entries(mine).filter(([k]) => k !== section));
          if (vote) Object.assign(next, { [section]: vote });
          set.mutate({ votes: { ...votes, [month]: next } });
        },
      }}
      controls={
        keySet
          ? {
              keySet,
              writing: write.isPending,
              failed: write.isError,
              error: write.error instanceof Error ? write.error.message : '',
              onWrite: () => write.mutate(month),
              lifeNote:
                proposed && !lifeNotes.some((n) => n.month === month)
                  ? {
                      text: proposed,
                      pending: set.isPending,
                      onKeep: () => decide('kept'),
                      onDismiss: () => decide('dismissed'),
                    }
                  : null,
            }
          : undefined
      }
    />
  );
  return year ? (
    <>
      <ViewSwitch view={view} onChange={setView} month={month} />
      {body}
    </>
  ) : (
    body
  );
}

/** Year in Review and the month itself, on the December brief. */
function ViewSwitch({
  view,
  onChange,
  month,
}: {
  view: 'year' | 'month';
  onChange: (v: 'year' | 'month') => void;
  month: string;
}) {
  const opts = [
    ['year', `${month.slice(0, 4)} year`],
    ['month', monthName(month, false)],
  ] as const;
  return (
    <div
      role="tablist"
      aria-label="Report view"
      className="mt-4 flex rounded-input bg-hairline p-1"
    >
      {opts.map(([v, label]) => (
        <button
          key={v}
          role="tab"
          type="button"
          aria-selected={view === v}
          onClick={() => onChange(v)}
          className={`min-h-9 flex-1 rounded-input type-body ${view === v ? 'bg-surface font-semibold shadow-soft' : 'text-ink-muted'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
