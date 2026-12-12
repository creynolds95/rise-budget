import { pruneOperational } from '../db/backup';
import { backupDate, expiredBackups } from './sql';

/**
 * Must match the housekeeping entry in wrangler.toml [triggers]. Kept out of src/index.ts: any
 * named export of the Worker's entry module has to be a handler function (or `default`), and
 * Wrangler/Miniflare reject a plain constant there ("not of type function or ExportedHandler").
 */
/** Nightly housekeeping rides the per-minute cron (one trigger, not two): 09:30 UTC. */
export function isHousekeepingTick(at: Date): boolean {
  return at.getUTCHours() === 9 && at.getUTCMinutes() === 30;
}
/**
 * The 1st of the month at 16:00 UTC (10-11 am Central), after the owner's morning syncs, and
 * on the hour until 23:00 UTC so a skipped tick or a late sync is caught up the same day. Not a
 * cron of its own (the free plan allows 5 per account): the per-minute tick checks the time.
 */
export function isMonthlyReportTick(at: Date): boolean {
  const h = at.getUTCHours();
  return at.getUTCDate() === 1 && h >= 16 && h <= 23 && at.getUTCMinutes() === 0;
}

export type HousekeepingResult = { pruned: string[]; rowsPruned: number };

/**
 * The nightly cleanup (ARCHITECTURE §8): prune operational rows, then thin backups (every night
 * for 90 days, one a month to 12 months, nothing older). The backup itself is written by the
 * `backup` GitHub workflow (`wrangler d1 export`),
 * which runs after this: a whole-database dump doesn't fit a free-plan Worker's CPU limit.
 */
export async function runHousekeeping(
  db: D1Database,
  bucket: R2Bucket,
  now: Date,
): Promise<HousekeepingResult> {
  const rowsPruned = await pruneOperational(db, now);
  const keys = await listBackups(bucket);
  const pruned = expiredBackups(
    keys.map((k) => k.key),
    now,
  );
  if (pruned.length) await bucket.delete(pruned);
  return { pruned, rowsPruned };
}

export async function listBackups(
  bucket: R2Bucket,
): Promise<{ key: string; date: string; bytes: number }[]> {
  const out: { key: string; date: string; bytes: number }[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: 'backups/', ...(cursor ? { cursor } : {}) });
    for (const o of page.objects) {
      const date = backupDate(o.key);
      if (date) out.push({ key: o.key, date, bytes: o.size });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
