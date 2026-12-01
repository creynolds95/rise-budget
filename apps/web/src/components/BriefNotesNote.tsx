import { useState } from 'react';
import { Link } from 'react-router';
import { BRIEF_NOTES_PATH, briefNotesPrompt } from '@rise/shared/report';
import { dismissedNotesPrompts, dismissNotesPrompt } from '../lib/notesPromptSeen';
import { useMe, useToday } from '../lib/queries';

/**
 * Last day of the month: "Any notes for your Monthly Brief?", linking to the notes box. Gone once
 * a note is kept for the month or the card is dismissed on this device. Follows the Alerts switch.
 */
export function BriefNotesNote() {
  const me = useMe().data;
  const today = useToday();
  const [dismissed, setDismissed] = useState(dismissedNotesPrompts);
  if (!me?.settings.alerts.monthlyReport) return null;
  const month = briefNotesPrompt(today, me.settings.monthlyReport.lifeNotes);
  if (!month || dismissed.includes(month)) return null;
  return (
    <section
      aria-label="Monthly Brief notes"
      className="mb-4 flex items-center justify-between gap-2 rounded-card bg-sage-100 pl-4 shadow-soft"
    >
      <Link
        to={BRIEF_NOTES_PATH}
        className="min-h-11 flex-1 py-3 type-body font-semibold text-sage-700"
      >
        Any notes for your Monthly Brief? ›
      </Link>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => {
          dismissNotesPrompt(month);
          setDismissed(dismissedNotesPrompts());
        }}
        className="flex size-11 shrink-0 items-center justify-center text-ink-muted"
      >
        ✕
      </button>
    </section>
  );
}
