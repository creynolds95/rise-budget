import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { Button } from '../components/primitives/Button';
import { Group } from '../components/primitives/Group';
import { Icon } from '../components/primitives/Icon';
import { briefNotesMonth } from '@rise/shared/report';
import { addMonths, monthName } from '../lib/dates';
import { RunReport } from '../components/reportParts';
import {
  useMe,
  useMonthlyReport,
  useSetMonthlyReport,
  useToday,
  useWriteMonthlySummary,
} from '../lib/queries';

/**
 * Everything the monthly report reads from the owner, in one place: who the household is, what
 * it is aiming for, where the weather comes from, and notes that carry into later months. All
 * of it is the owner's own words; the report treats it as true and current.
 */
export function MonthlyReportSettings() {
  const me = useMe().data;
  const set = useSetMonthlyReport();
  const today = useToday();
  const last = addMonths(today.slice(0, 7), -1);
  // On the month's last day the note is for this month; after that, for the month just ended.
  const noteMonth = briefNotesMonth(today);
  const { hash } = useLocation();
  const ready = Boolean(me);
  // The push and the Dashboard banner link to #report-note: land on the box, ready to type.
  useEffect(() => {
    if (!ready || hash !== '#report-note') return;
    const box = document.getElementById('report-note');
    box?.scrollIntoView({ block: 'center' });
    box?.focus({ preventScroll: true });
  }, [ready, hash]);
  if (!me) return null;
  const s = me.settings.monthlyReport;
  const kept = s.lifeNotes.filter((n) => n.status === 'kept');
  return (
    <div className="space-y-6">
      <LastRun month={last} />
      <Group title="Your household">
        <Words
          id="report-profile"
          label="Who you are"
          placeholder="e.g. Two adults, one young child in daycare, a mortgage and student loans"
          value={s.profile}
          max={400}
          pending={set.isPending}
          onSave={(v) => set.mutate({ profile: v })}
        />
        <Words
          id="report-priorities"
          label="What you are aiming for"
          placeholder="e.g. Pay down loans, build an emergency fund, save for a family trip"
          value={s.priorities}
          max={300}
          pending={set.isPending}
          onSave={(v) => set.mutate({ priorities: v })}
        />
      </Group>

      <Group title="Notes for later months">
        {kept.length > 0 && (
          <ul className="divide-y divide-hairline">
            {kept.map((n) => (
              <li key={n.month} className="flex items-start justify-between gap-3 py-3">
                <p className="type-body">
                  <span className="type-caption text-ink-muted">{monthName(n.month, true)} </span>
                  {n.text}
                </p>
                <button
                  type="button"
                  aria-label={`Remove the note for ${monthName(n.month, true)}`}
                  disabled={set.isPending}
                  onClick={() =>
                    set.mutate({ lifeNotes: s.lifeNotes.filter((x) => x.month !== n.month) })
                  }
                  className="flex size-11 shrink-0 items-center justify-center text-ink-muted"
                >
                  <Icon name="close" size={18} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <Words
          id="report-note"
          label={`A note for ${monthName(noteMonth, true)}`}
          placeholder="e.g. The vet bill was a one-time expense"
          value=""
          max={160}
          clearOnSave
          pending={set.isPending}
          onSave={(text) =>
            set.mutate({
              lifeNotes: [
                ...s.lifeNotes.filter((n) => n.month !== noteMonth),
                { month: noteMonth, text, status: 'kept' as const },
              ].slice(-12),
            })
          }
        />
      </Group>

      <Group title="Weather and gas">
        <Zip zip={s.zip} pending={set.isPending} onSave={(zip) => set.mutate({ zip })} />
      </Group>
    </div>
  );
}

/** A short text box in the owner's words, saved on its own button. */
function Words({
  id,
  label,
  placeholder,
  value,
  max,
  pending,
  clearOnSave = false,
  onSave,
}: {
  id: string;
  label: string;
  /** Faint example text, gone as soon as the owner types. */
  placeholder: string;
  value: string;
  max: number;
  pending: boolean;
  clearOnSave?: boolean;
  onSave: (v: string) => void;
}) {
  const [v, setV] = useState(value);
  const text = v.trim();
  return (
    <div className="space-y-2 py-3">
      <label htmlFor={id} className="type-body">
        {label}
      </label>
      <textarea
        id={id}
        rows={3}
        maxLength={max}
        placeholder={placeholder}
        value={v}
        onChange={(e) => setV(e.target.value)}
        className="w-full rounded-input bg-hairline px-3 py-2 type-body placeholder:text-ink-faint"
      />
      <Button
        disabled={pending || text === value || (clearOnSave && text === '')}
        onClick={() => {
          onSave(text);
          if (clearOnSave) setV('');
        }}
      >
        Save
      </Button>
    </div>
  );
}

/** The ZIP that weather and gas prices are looked up for. Only the ZIP leaves the app. */
function Zip({
  zip,
  pending,
  onSave,
}: {
  zip: string;
  pending: boolean;
  onSave: (zip: string) => void;
}) {
  const [v, setV] = useState(zip);
  const ok = /^(\d{5})?$/.test(v);
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 py-2">
      <label htmlFor="report-zip" className="type-body">
        ZIP
      </label>
      <div className="flex items-center gap-2">
        <input
          id="report-zip"
          inputMode="numeric"
          maxLength={5}
          value={v}
          onChange={(e) => setV(e.target.value.replace(/\D/g, ''))}
          className="money h-11 w-24 rounded-input bg-hairline px-3 text-right type-body"
        />
        <Button disabled={!ok || pending || v === zip} onClick={() => onSave(v)}>
          Save
        </Button>
      </div>
    </div>
  );
}

/** The last finished month's run report, with the owner's Run again. */
function LastRun({ month }: { month: string }) {
  const q = useMonthlyReport(month);
  const write = useWriteMonthlySummary(month);
  if (!q.data) return null;
  return (
    <Group title={`Last run · ${monthName(month, true)}`}>
      <div className="py-3">
        <RunReport
          report={q.data.report}
          controls={{
            keySet: q.data.keySet,
            writing: write.isPending,
            failed: write.isError,
            error: write.error instanceof Error ? write.error.message : '',
            onWrite: () => write.mutate(month),
          }}
        />
      </div>
    </Group>
  );
}
