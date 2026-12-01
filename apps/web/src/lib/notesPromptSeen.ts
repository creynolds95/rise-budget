/** Which months' "any notes for the Brief?" banner this device dismissed. Months only. */
const KEY = 'rise.dismissedNotesPrompt';

export function dismissedNotesPrompts(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function dismissNotesPrompt(month: string): void {
  const seen = dismissedNotesPrompts();
  if (seen.includes(month)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify([...seen, month].slice(-24)));
  } catch {
    /* storage unavailable: the banner shows again on the next visit that day */
  }
}
