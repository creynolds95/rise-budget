import { PatchSettingsBody } from '@rise/shared/schemas';
import { Hono } from 'hono';
import { z } from 'zod';
import { getUser, updateSettings } from '../db';
import type { AppEnv } from '../env';
import { localToday } from '../lib/dates';
import { AppError } from '../lib/errors';
import { answerHeldHomeValue, refreshHomeValue } from '../lib/homeValue';
import { lookupZip } from '../lib/reportContext';
import { refreshRecurring } from '../lib/recurring';
import { body } from '../lib/validate';

export const me = new Hono<AppEnv>();

me.get('/', async (c) => {
  const user = await getUser(c.get('userId'), c.env.DB);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
  return c.json(user);
});

me.patch('/settings', async (c) => {
  const patch = await body(c, PatchSettingsBody);
  const userId = c.get('userId');
  if (patch.monthlyReport) {
    // The ZIP's coordinates are looked up once, here, so the monthly report never depends on the
    // lookup service being up on the 1st. A failed lookup stores none and the report tries itself.
    const zip = patch.monthlyReport.zip;
    if (zip === undefined) delete patch.monthlyReport.place;
    else patch.monthlyReport.place = zip ? await lookupZip(zip, fetch) : null;
  }
  const settings = await updateSettings(userId, c.env.DB, patch);
  if (!settings) throw new AppError(404, 'NOT_FOUND', 'User not found');
  // Surplus suggestions come from the cash accounts; a new choice re-detects them now.
  if (patch.cashAccountIds) {
    const user = await getUser(userId, c.env.DB);
    await refreshRecurring(c.env.DB, userId, localToday(user?.timezone ?? 'America/Chicago'));
  }
  return c.json(settings);
});

/** "Refresh now": one valuation request, counted against the same monthly cap as the schedule. */
me.post('/home-value/refresh', async (c) => {
  const r = await refreshHomeValue(c.env.DB, c.env, c.get('userId'), new Date());
  const user = await getUser(c.get('userId'), c.env.DB);
  return c.json({ ...r, settings: user?.settings.homeValue ?? null });
});

/** The owner's yes or no to a value that moved a lot. */
me.post('/home-value/held', async (c) => {
  const { accept } = await body(c, z.object({ accept: z.boolean() }));
  const ok = await answerHeldHomeValue(c.env.DB, c.get('userId'), accept, new Date());
  if (!ok) throw new AppError(409, 'CONFLICT', 'Nothing is waiting for an answer');
  return c.json({ ok: true });
});
