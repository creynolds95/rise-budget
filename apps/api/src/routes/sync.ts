import { RunSyncBody, SYNC_TIMES_DEFAULT } from '@rise/shared/schemas';
import { Hono } from 'hono';
import { getUser, listSyncRuns } from '../db';
import type { AppEnv } from '../env';
import { runsToShow } from '../lib/dates';
import { AppError } from '../lib/errors';
import { applyFollows } from '../lib/follow';
import { applyLoanPayments } from '../lib/loanPayments';
import { body } from '../lib/validate';
import { runSync } from '../sync/run';
import { SYNC_DAILY_LIMIT, manualSyncsLeft } from '../sync/schedule';
import { sourceFromEnv } from '../sync/source';

export const sync = new Hono<AppEnv>();

/** Manual trigger (SPEC §6.1). Read-only by protocol: SimpleFIN cannot move money. */
sync.post('/run', async (c) => {
  // SimpleFIN allows 24 requests in any rolling 24 h. Manual syncs may use what the scheduled
  // runs still to come don't need, so the next scheduled sync never fails for lack of quota.
  const [user, recent] = await Promise.all([
    getUser(c.get('userId'), c.env.DB),
    listSyncRuns(c.get('userId'), c.env.DB, SYNC_DAILY_LIMIT + 1),
  ]);
  const now = new Date();
  const { left, nextFreeAt } = manualSyncsLeft(
    recent.map((r) => Date.parse(r.started_at)),
    user?.settings.syncTimes ?? SYNC_TIMES_DEFAULT,
    user?.timezone ?? 'America/Chicago',
    now,
  );
  if (left === 0) {
    const when = nextFreeAt
      ? ` The next opens ${new Intl.DateTimeFormat('en-US', {
          timeZone: user?.timezone ?? 'America/Chicago',
          hour: 'numeric',
          minute: '2-digit',
        }).format(nextFreeAt)}.`
      : '';
    throw new AppError(
      429,
      'RATE_LIMITED',
      `No manual syncs left right now: SimpleFIN allows 24 a day and the rest are held for your scheduled syncs.${when}`,
    );
  }
  const source = sourceFromEnv(c.env);
  if (!source) throw new AppError(409, 'CONFLICT', 'SimpleFIN is not connected yet');
  const { since } = await body(c, RunSyncBody);
  const result = await runSync(c.env.DB, c.get('userId'), source, since ? { since } : {});
  if (result.status !== 'failed') {
    await applyLoanPayments(c.env.DB, c.get('userId')).catch(() => undefined);
    await applyFollows(c.env.DB, c.get('userId')).catch(() => undefined);
  }
  return c.json(result);
});

sync.get('/status', async (c) => {
  const source = sourceFromEnv(c.env);
  // Every run from today (Central), at least the last 10; one cheap read capped at 40 rows.
  const [user, all] = await Promise.all([
    getUser(c.get('userId'), c.env.DB),
    listSyncRuns(c.get('userId'), c.env.DB, 40),
  ]);
  const runs = runsToShow(all, user?.timezone ?? 'America/Chicago');
  return c.json({
    mode: source?.mode ?? 'off',
    runs: runs.map((r) => ({
      id: r.id,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      status: r.status,
      accountsTouched: r.accounts_touched,
      rowsInserted: r.rows_inserted,
      rowsUpdated: r.rows_updated,
      errors: r.error_json ? (JSON.parse(r.error_json) as unknown[]) : [],
    })),
  });
});
