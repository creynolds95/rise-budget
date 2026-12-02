/** Today as `YYYY-MM-DD` in the user's timezone (SPEC: dates are local, America/Chicago). */
export function localToday(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * Keep every run from the user's current local day, but never fewer than `min` (so a quiet
 * day still shows recent history). `runs` must be newest first.
 */
export function runsToShow<T extends { started_at: string }>(
  runs: T[],
  timeZone: string,
  min = 10,
  now = new Date(),
): T[] {
  const today = localToday(timeZone, now);
  const todayCount = runs.filter(
    (r) => localToday(timeZone, new Date(r.started_at)) === today,
  ).length;
  return runs.slice(0, Math.max(min, todayCount));
}
