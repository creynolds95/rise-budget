import type { MonthlyReport, ReportCategory, ReportData, ReportSection } from '@rise/shared/report';
import { createContext, useContext } from 'react';
import { formatCents } from '../lib/money';
import { isDemo, PCT_MASK } from '../lib/demo';
import { monthName } from '../lib/dates';
import { Button } from './primitives/Button';
import { MoneyText } from './primitives/MoneyText';

// Pieces the card layout and the newsletter layout of the Monthly Brief share.
export interface ReportControls {
  keySet: boolean;
  writing: boolean;
  failed: boolean;
  /** The server's reason the last run failed, when it gave one. */
  error?: string;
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
export const VotingContext = createContext<ReportVoting | null>(null);

/**
 * Late postings (card purchases that settle into the month) moved the figures after this was
 * written. The report is left exactly as it was; running it again is the owner's call.
 */
export function DriftNote({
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
export function SourcesLine({ sources }: { sources: ReportData['sources'] }) {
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

export const pct = (bp: number) => (isDemo() ? PCT_MASK : `${(bp / 100).toFixed(1)}%`);

const THUMB_LABEL = { up: 'Helpful', down: 'Not helpful' } as const;

/** Two small thumbs; the chosen one is filled. Tapping it again takes the vote back. */
export function Thumbs({ section }: { section: ReportSection }) {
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

/** Biggest swings against last month: right of the line is more spending, left is less. */
export function DeltaBars({ rows, sparse }: { rows: ReportCategory[]; sparse: boolean }) {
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

/** A few months of one number as a line, newest on the right. Shape only: no axis. */
export function Sparkline({ values, label }: { values: readonly number[]; label: string }) {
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

/** A fact the report spotted; kept, it is told to the next months' reports so a change is explained once. */
export function LifeNote({ note }: { note: NonNullable<ReportControls['lifeNote']> }) {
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

/** "Dec 1, 9:42 AM" in the owner's timezone; empty when there is no run time. */
export function generatedLabel(iso: string | null, timeZone = 'America/Chicago'): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}

/**
 * The run report: how the brief was made and when. Lives in the brief's info sheet and in
 * Settings > Monthly Brief, never at the foot of the brief itself.
 */
export function RunReport({
  report,
  controls,
}: {
  report: Pick<MonthlyReport, 'month' | 'generatedAt' | 'model' | 'data'>;
  controls?:
    Pick<ReportControls, 'keySet' | 'writing' | 'failed' | 'error' | 'onWrite'> | undefined;
}) {
  const when = generatedLabel(report.generatedAt);
  const written = report.model !== null && report.model !== 'none';
  return (
    <div className="space-y-3" data-testid="run-report">
      <dl className="space-y-1 type-body">
        <div className="flex justify-between gap-3">
          <dt className="text-ink-muted">Status</dt>
          <dd>{written ? 'Written' : 'Figures only'}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-ink-muted">Generated</dt>
          <dd className="tabular-nums">{when || 'Not yet'}</dd>
        </div>
      </dl>
      {report.data.sources.length > 0 && <SourcesLine sources={report.data.sources} />}
      {controls?.keySet && (
        <>
          <Button disabled={controls.writing} onClick={controls.onWrite}>
            {controls.writing ? 'Writing…' : 'Run again'}
          </Button>
          {controls.failed && (
            <p role="alert" className="type-caption text-clay-text">
              {controls.error || 'The summary could not be written. Try again.'}
            </p>
          )}
        </>
      )}
    </div>
  );
}
