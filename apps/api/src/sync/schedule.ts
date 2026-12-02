/** Cron fires every minute; the owner's chosen times decide which ticks actually sync. A skipped
 * tick is one small read and no writes. */
export const SYNC_CRON = '* * * * *';

/** SimpleFIN allows 24 requests in any rolling 24 hours; manual and scheduled share them. */
export const SYNC_DAILY_LIMIT = 24;

const DAY_MS = 86_400_000;

/**
 * Manual syncs allowed right now without ever starving a scheduled one. `runStarts` are the
 * start times (ms) of recent runs; `timesNow` is `syncTimes` in minutes after local midnight.
 *
 * A manual sync made now stays in the 24 h window until tomorrow, so it is checked against every
 * scheduled run still to come (each one's window holds the runs in the 24 h before it, plus the
 * scheduled runs up to it). The answer is the tightest of those checks, never below 0.
 */
export function manualSyncsLeft(
  runStarts: readonly number[],
  times: readonly number[],
  timeZone: string,
  now: Date,
): { left: number; nextFreeAt: number | null } {
  const n = now.getTime();
  const past = (cutoff: number) => runStarts.filter((t) => t > cutoff && t <= n).length;
  const { minute } = localParts(now, timeZone);
  const minuteStart = n - (n % 60_000);
  // Upcoming scheduled runs in the next 24 h, soonest first.
  const upcoming = times
    .map((t) => minuteStart + ((((t - minute) % 1440) + 1440) % 1440) * 60_000)
    .sort((a, b) => a - b);
  let left = SYNC_DAILY_LIMIT - past(n - DAY_MS);
  upcoming.forEach((at, i) => {
    left = Math.min(left, SYNC_DAILY_LIMIT - past(at - DAY_MS) - (i + 1));
  });
  left = Math.max(0, left);
  // When none are left: the moment the oldest run in the window ages out.
  const inWindow = runStarts.filter((t) => t > n - DAY_MS && t <= n).sort((a, b) => a - b);
  return {
    left,
    nextFreeAt: left === 0 && inWindow[0] !== undefined ? inWindow[0] + DAY_MS : null,
  };
}

function localParts(at: Date, timeZone: string): { minute: number; weekday: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return { minute: Number(get('hour')) * 60 + Number(get('minute')), weekday: get('weekday') };
}

/**
 * Whether this tick is one of the owner's sync times, and whether it is the weekly deep re-read
 * (the earliest chosen time on Sunday, local time).
 */
export function syncSlot(
  times: readonly number[],
  timeZone: string,
  at: Date,
): { due: boolean; deep: boolean } {
  const { minute, weekday } = localParts(at, timeZone);
  const due = times.includes(minute);
  return { due, deep: due && weekday === 'Sun' && minute === Math.min(...times) };
}
