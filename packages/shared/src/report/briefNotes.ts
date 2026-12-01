/**
 * The last-day nudge: "any notes for the Monthly Brief?" Pure, so the push and the Dashboard
 * banner agree on when it is due and which month the note belongs to.
 */

const addMonth = (month: string, by: number): string => {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1));
  return d.toISOString().slice(0, 7);
};

/** Whether `day` (YYYY-MM-DD, the owner's local date) is the last day of its month. */
export function isLastDayOfMonth(day: string): boolean {
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000);
  return next.getUTCDate() === 1;
}

/** The month a note written today is for: this month on its last day, else the month just ended. */
export function briefNotesMonth(day: string): string {
  const month = day.slice(0, 7);
  return isLastDayOfMonth(day) ? month : addMonth(month, -1);
}

/**
 * The month to ask about, or null when it is not the last day or a kept note already covers
 * that month. Only kept notes feed the Brief, so only they count.
 */
export function briefNotesPrompt(
  day: string,
  lifeNotes: readonly { month: string; status: string }[],
): string | null {
  if (!isLastDayOfMonth(day)) return null;
  const month = day.slice(0, 7);
  return lifeNotes.some((n) => n.month === month && n.status === 'kept') ? null : month;
}

/** Where the push and the banner open: Settings → Monthly Brief, at the notes box. */
export const BRIEF_NOTES_PATH = '/settings/monthly#report-note';
