import { PatchSeriesBody } from '@rise/shared/schemas';
import { Hono } from 'hono';
import {
  displayNamesFor,
  getUser,
  listSeries,
  listVariableBills,
  setSeriesStatusStmt,
} from '../db';
import type { AppEnv } from '../env';
import { localToday } from '../lib/dates';
import { AppError } from '../lib/errors';
import { refreshRecurring } from '../lib/recurring';
import { body } from '../lib/validate';

export const recurring = new Hono<AppEnv>();

/** Adds the owner's rename (merchant_meta, a primary-key lookup) so a line can show their name. */
async function withRenames<T extends { merchantNormalized: string }>(
  userId: string,
  db: D1Database,
  rows: T[],
): Promise<(T & { merchantDisplay: string | null })[]> {
  const names = await displayNamesFor(
    userId as never,
    db,
    rows.map((r) => r.merchantNormalized),
  );
  return rows.map((r) => ({ ...r, merchantDisplay: names.get(r.merchantNormalized) ?? null }));
}

/** Detected series, soonest first. Broken ones read "Netflix hasn't charged since July". */
recurring.get('/', async (c) => {
  const userId = c.get('userId');
  return c.json(await withRenames(userId, c.env.DB, await listSeries(userId, c.env.DB)));
});

/** Variable bills (amount changes, date has a pattern): read only by the Dashboard's Coming up. */
recurring.get('/variable', async (c) => {
  const userId = c.get('userId');
  return c.json(await withRenames(userId, c.env.DB, await listVariableBills(userId, c.env.DB)));
});

/** Re-detect now (sync does this on every run). */
recurring.post('/refresh', async (c) => {
  const userId = c.get('userId');
  const user = await getUser(userId, c.env.DB);
  await refreshRecurring(c.env.DB, userId, localToday(user?.timezone ?? 'America/Chicago'));
  return c.json(await listSeries(userId, c.env.DB));
});

/**
 * "It ended" stops watching a detected series (refresh never revives it); "Track again" hands
 * it back to refresh, which recomputes its status on the next sync.
 */
recurring.patch('/:id', async (c) => {
  const { status } = await body(c, PatchSeriesBody);
  const res = await setSeriesStatusStmt(c.get('userId'), c.env.DB, c.req.param('id'), status).run();
  if (res.meta.changes === 0) throw new AppError(404, 'NOT_FOUND', 'Series not found');
  return c.body(null, 204);
});
