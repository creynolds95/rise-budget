import { MonthlyReport, ReportData, ReportNarrative } from '@rise/shared/report';
import { addPeriods, hasEnded } from '@rise/shared/budget';
import { PeriodId } from '@rise/shared/schemas';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { getReportRow, getUser } from '../db';
import type { AppEnv } from '../env';
import { localToday } from '../lib/dates';
import { AppError } from '../lib/errors';
import { briefJobId, briefJobState, ownsBriefJob } from '../lib/briefJob';
import { computeReportData, contextOptions } from '../lib/monthlyReport';

/**
 * The monthly report (SPEC §12.6). Reading never needs a key: with no stored narrative it
 * returns the computed figures and `narrative: null`, and the app draws everything but the
 * written text. Only generating calls the model.
 */
export const monthlyReport = new Hono<AppEnv>();

const Query = z.object({ month: PeriodId });

async function load(c: Context<AppEnv>) {
  const userId = c.get('userId');
  const user = await getUser(userId, c.env.DB);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
  const today = localToday(user.timezone);
  const goals = user.settings.savings?.goals ?? [];
  return { userId, user, today, goals };
}

monthlyReport.get('/', async (c) => {
  const q = Query.safeParse(c.req.query());
  if (!q.success) throw new AppError(400, 'BAD_REQUEST', 'month is required (YYYY-MM)');
  const { month } = q.data;
  const { userId, user, today, goals } = await load(c);
  const row = await getReportRow(userId, c.env.DB, month);
  const stored =
    row &&
    MonthlyReport.safeParse({
      month,
      generatedAt: row.generated_at,
      model: row.model,
      data: ReportData.safeParse(JSON.parse(row.data_json)).data,
      narrative: ReportNarrative.safeParse(JSON.parse(row.narrative_json)).data ?? null,
    });
  const report: MonthlyReport =
    stored && stored.success
      ? stored.data
      : {
          month,
          generatedAt: null,
          model: null,
          data: await computeReportData(
            userId,
            c.env.DB,
            month,
            today,
            goals,
            null,
            contextOptions(user.settings, {}),
          ),
          narrative: null,
        };
  return c.json({
    report,
    keySet: Boolean(c.env.ANTHROPIC_API_KEY),
    zip: user.settings.monthlyReport.zip,
    gasKeySet: Boolean(c.env.EIA_API_KEY),
    lifeNotes: user.settings.monthlyReport.lifeNotes,
    profile: user.settings.monthlyReport.profile,
    priorities: user.settings.monthlyReport.priorities,
  });
});

/**
 * Whether last month's report is ready, for the Dashboard card: its month and whether it has a
 * written note. One primary-key read; null when there is none (or the card is switched off).
 */
monthlyReport.get('/ready', async (c) => {
  const { userId, user, today } = await load(c);
  if (!user.settings.alerts.monthlyReport) return c.json({ ready: null });
  const month = addPeriods(today.slice(0, 7), -1);
  const row = await getReportRow(userId, c.env.DB, month);
  return c.json({
    ready: row ? { month, generatedAt: row.generated_at, written: row.model !== 'none' } : null,
  });
});

/**
 * Start writing (or rewriting) one month's narrative. Returns at once with a job id; the model
 * runs in a Workflow (lib/briefJob.ts). Needs the owner's key to be set.
 */
monthlyReport.post('/generate', async (c) => {
  const body = Query.safeParse(await c.req.json().catch(() => null));
  if (!body.success) throw new AppError(400, 'BAD_REQUEST', 'month is required (YYYY-MM)');
  if (!c.env.ANTHROPIC_API_KEY)
    throw new AppError(
      409,
      'CONFLICT',
      'No Anthropic API key is set on this deployment (ANTHROPIC_API_KEY)',
    );
  const { month } = body.data;
  const { userId, today } = await load(c);
  if (!hasEnded(month, today))
    throw new AppError(
      409,
      'CONFLICT',
      'That month is not over yet. Its report arrives on the 1st.',
    );
  if (!c.env.BRIEF)
    throw new AppError(503, 'INTERNAL', 'The background writer is not set up on this deployment');
  const id = briefJobId(userId, month);
  await c.env.BRIEF.create({ id, params: { userId, month } });
  return c.json({ jobId: id }, 202);
});

/** Where a started job is: writing, done, or failed (with the reason, never the key). */
monthlyReport.get('/generate/:jobId', async (c) => {
  const id = c.req.param('jobId');
  if (!ownsBriefJob(c.get('userId'), id)) throw new AppError(404, 'NOT_FOUND', 'No such job');
  if (!c.env.BRIEF) throw new AppError(404, 'NOT_FOUND', 'No such job');
  const instance = await c.env.BRIEF.get(id).catch(() => null);
  if (!instance) throw new AppError(404, 'NOT_FOUND', 'No such job');
  const s = await instance.status();
  const state = briefJobState(s.status);
  return c.json({
    state,
    ...(state === 'failed'
      ? { error: s.error?.message || 'The summary could not be written. Try again.' }
      : {}),
  });
});
