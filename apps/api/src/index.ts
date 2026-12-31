import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import type { AppEnv } from './env';
import { errorBody, renderError } from './lib/errors';
import { activityLog } from './lib/activity';
import { idempotency } from './lib/idempotency';
import { requireAuth } from './lib/session';
import { flushUsage, meter, meterDb, type Tally } from './lib/usage';
import { usage } from './routes/usage';
import { auth } from './routes/auth';
import { accounts } from './routes/accounts';
import { categories, categoryGroups } from './routes/categories';
import { merchants, rules } from './routes/rules';
import { me } from './routes/me';
import { investments } from './routes/investments';
import { monarchImport } from './routes/monarchImport';
import { networth } from './routes/networth';
import { allocations, periods } from './routes/periods';
import { savingsAssignments } from './routes/savingsAssignments';
import { cashToPayday } from './routes/cashToPayday';
import { recurring } from './routes/recurring';
import { reports } from './routes/reports';
import { monthlyReport } from './routes/monthlyReport';
import { contextOptions, runMonthlyReportCron, type ReportWindow } from './lib/monthlyReport';
import { tags } from './routes/tags';
import { txnTemplates } from './routes/txnTemplates';
import { push } from './routes/push';
import { connector } from './routes/connector';
import { mcp } from './routes/mcp';
import { review } from './routes/review';
import { sync } from './routes/sync';
import { transactions } from './routes/transactions';
import { dataExport } from './routes/export';
import { devices } from './routes/devices';
import { diagnostics } from './routes/diagnostics';
import { findUserIdByEmail, getUser } from './db';
import type { Env } from './env';
import { homeValueNightly } from './lib/homeValue';
import { isHousekeepingTick, isMonthlyReportTick, runHousekeeping } from './backup/run';
import { applyFollows } from './lib/follow';
import { applyLoanPayments } from './lib/loanPayments';
import { notifyBriefReady, runPush } from './lib/push';
import { addPeriods } from '@rise/shared/budget';
import { DEEP_OVERLAP_DAYS, OVERLAP_DAYS, runSync } from './sync/run';
import { SYNC_CRON, syncSlot } from './sync/schedule';
import { sourceFromEnv } from './sync/source';

/** Everything is under /api; the rest of the origin is the web app (Workers Static Assets). */
export const app = new Hono<AppEnv>().basePath('/api');

// JSON only: nothing here should ever render, frame or load anything (C17 / L2).
app.use(
  '*',
  secureHeaders({
    contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    crossOriginResourcePolicy: 'same-origin',
  }),
);

// Every request counts the D1 rows it reads and writes, for the Settings usage meter.
app.use('*', meter);

// Public: health and the auth handshake. There is no signup route (SPEC §9).
app.get('/health', (c) => c.json({ ok: true as const }));
app.route('/auth', auth);
// The optional Claude connector: its link carries its own secret (SPEC §12.3).
app.route('/mcp', mcp);

// Everything else requires a valid access token (T16).
app.use('*', requireAuth);
app.use('*', activityLog);
app.use('*', idempotency);
app.route('/me', me);
app.route('/devices', devices);
app.route('/usage', usage);
app.route('/accounts', accounts);
app.route('/networth', networth);
app.route('/investments', investments);
app.route('/category-groups', categoryGroups);
app.route('/categories', categories);
app.route('/rules', rules);
app.route('/merchants', merchants);
app.route('/periods', periods);
app.route('/allocations', allocations);
app.route('/savings-assignments', savingsAssignments);
app.route('/transactions', transactions);
app.route('/tags', tags);
app.route('/txn-templates', txnTemplates);
app.route('/push', push);
app.route('/connector', connector);
app.route('/sync', sync);
app.route('/diagnostics', diagnostics);
app.route('/recurring', recurring);
app.route('/cash-to-payday', cashToPayday);
app.route('/review', review);
app.route('/reports/monthly', monthlyReport);
app.route('/reports', reports);
app.route('/export', dataExport);
app.route('/import/monarch', monarchImport);

app.notFound((c) =>
  c.json(errorBody('NOT_FOUND', `No route for ${c.req.method} ${c.req.path}`), 404),
);
app.onError(renderError);

/**
 * One per-minute cron (ARCHITECTURE §6): SimpleFIN sync in the owner's chosen slots, and nightly
 * housekeeping (§8) on the 09:30 UTC tick (early morning Central), before the GitHub backup job. Single-user, so sync runs for the configured owner.
 */
export async function scheduled(event: ScheduledController, env: Env): Promise<void> {
  if (isMonthlyReportTick(new Date(event.scheduledTime))) {
    await monthlyReportStep(env, env.DB, new Date(event.scheduledTime), 'first').catch(
      (e: unknown) =>
        log({
          job: 'monthly-report',
          ok: false,
          error: e instanceof Error ? e.message : String(e),
        }),
    );
  }
  let job = isHousekeepingTick(new Date(event.scheduledTime)) ? 'housekeeping' : 'sync';
  const started = Date.now();
  const tally: Tally = { read: 0, written: 0 };
  const db = meterDb(env.DB, tally);
  let failed = false;
  let idleTick = false;
  const housekeepingRan = job === 'housekeeping';
  try {
    if (job === 'housekeeping') {
      const r = await runHousekeeping(db, env.BACKUPS, new Date(event.scheduledTime));
      log({
        job,
        ok: true,
        ms: Date.now() - started,
        backupsPruned: r.pruned.length,
        rowsPruned: r.rowsPruned,
      });
      // Last, and only a retry on nights 2 and 3: a report problem must never fail housekeeping.
      await monthlyReportStep(env, db, new Date(event.scheduledTime), 'retry').catch((e: unknown) =>
        log({
          job,
          ok: false,
          step: 'monthly-report',
          error: e instanceof Error ? e.message : String(e),
        }),
      );
      await homeValueStep(env, db, new Date(event.scheduledTime)).catch((e: unknown) =>
        log({
          job,
          ok: false,
          step: 'home-value',
          error: e instanceof Error ? e.message : String(e),
        }),
      );
      // The one per-minute trigger also carries the owner's sync slots; a slot at this exact
      // minute still runs, as it did when this was a separate cron.
      job = 'sync';
    }
    const source = sourceFromEnv(env);
    if (!source || !env.SIMPLEFIN_OWNER_EMAIL) return;
    const userId = await findUserIdByEmail(db, env.SIMPLEFIN_OWNER_EMAIL);
    if (!userId) return;
    let deep = false;
    if (event.cron === SYNC_CRON) {
      // The per-minute tick only syncs at the owner's chosen times. Skipped ticks write nothing
      // (not even the usage row), so idle minutes cost one small read each.
      const user = await getUser(userId, env.DB);
      if (!user) return;
      const slot = syncSlot(user.settings.syncTimes, user.timezone, new Date(event.scheduledTime));
      if (!slot.due) {
        if (!housekeepingRan) {
          tally.read = tally.written = 0;
          idleTick = true;
        }
        return;
      }
      deep = slot.deep;
    }
    // An idle cron run (nothing new from the bank) skips the CPU-heavy recurring re-detection.
    // Once a week it re-reads five weeks back, for rows a bank backfills late.
    const r = await runSync(db, userId, source, {
      skipRecurringWhenIdle: true,
      overlapDays: deep ? DEEP_OVERLAP_DAYS : OVERLAP_DAYS,
    });
    if (r.status !== 'failed') {
      // A loan-payment hiccup must not fail the sync; the Debt page still offers Apply by hand.
      await applyLoanPayments(db, userId, new Date(event.scheduledTime)).catch((e: unknown) =>
        log({
          job,
          ok: false,
          step: 'loan-payments',
          error: e instanceof Error ? e.message : String(e),
        }),
      );
      await applyFollows(db, userId, new Date(event.scheduledTime)).catch((e: unknown) =>
        log({
          job,
          ok: false,
          step: 'follow',
          error: e instanceof Error ? e.message : String(e),
        }),
      );
    }
    // After every sync, failed ones too: a bank needing a look is itself an alert.
    await runPush(
      userId,
      db,
      new Date(event.scheduledTime),
      r.rowsInserted > 0 ? r.id : undefined,
    ).catch((e: unknown) =>
      log({ job, ok: false, step: 'push', error: e instanceof Error ? e.message : String(e) }),
    );
    log({ job, ok: r.status !== 'failed', ms: Date.now() - started, status: r.status });
  } catch (e) {
    // Rethrown so the Cron Trigger is marked failed in Cloudflare too; the Dashboard flags a
    // failed sync or a late backup from what's stored (C6).
    log({
      job,
      ok: false,
      ms: Date.now() - started,
      error: e instanceof Error ? e.message : String(e),
    });
    failed = true;
    throw e;
  } finally {
    await flushUsage(
      env.DB,
      tally,
      0,
      `cron ${housekeepingRan ? 'housekeeping' : job}`,
      new Date(),
      idleTick ? undefined : { kind: 'cron', ms: Date.now() - started, failed },
    );
  }
}

/** Nightly home value refresh for the owner; a no-op unless switched on in settings. */
async function homeValueStep(env: Env, db: D1Database, now: Date): Promise<void> {
  if (!env.SIMPLEFIN_OWNER_EMAIL) return;
  const userId = await findUserIdByEmail(db, env.SIMPLEFIN_OWNER_EMAIL);
  if (userId) await homeValueNightly(db, env, userId, now);
}

/** Last month's report: written on the 1st, retried on nights 2 and 3 if it did not land. */
async function monthlyReportStep(
  env: Env,
  db: D1Database,
  now: Date,
  window: ReportWindow,
): Promise<void> {
  const day = now.getUTCDate();
  if (window === 'first' ? day !== 1 : day < 2 || day > 3) return;
  if (!env.SIMPLEFIN_OWNER_EMAIL) return;
  const userId = await findUserIdByEmail(db, env.SIMPLEFIN_OWNER_EMAIL);
  const user = userId ? await getUser(userId, db) : null;
  if (!userId || !user) return;
  const result = await runMonthlyReportCron(
    userId,
    db,
    env.ANTHROPIC_API_KEY,
    user.settings.savings?.goals ?? [],
    now,
    window,
    fetch,
    {
      ...contextOptions(user.settings, {
        eia: env.EIA_API_KEY,
        fred: env.FRED_API_KEY,
        bls: env.BLS_API_KEY,
        census: env.CENSUS_API_KEY,
      }),
      // The 1st's tick waits for a sync after local midnight (1 am at the latest, Central).
      ...(window === 'first'
        ? { syncedSince: `${now.toISOString().slice(0, 8)}01T06:00:00Z` }
        : {}),
    },
  );
  if (result === 'waiting') log({ job: 'monthly-report', ok: true, waiting: 'no sync yet' });
  else if (result !== 'skipped') log({ job: 'monthly-report', ok: result === 'done', window });
  // Told once, by the run that wrote it; a failed push never fails the report or the cron.
  if (result === 'done') {
    const month = addPeriods(now.toISOString().slice(0, 7), -1);
    await notifyBriefReady(userId, db, month, now).catch((e: unknown) =>
      log({ job: 'monthly-report', ok: false, step: 'notify', error: String(e) }),
    );
  }
}

/** One JSON line per cron run, for Workers Logs ([observability] in wrangler.toml). */
function log(entry: Record<string, unknown>) {
  (entry['ok'] ? console.log : console.error)(JSON.stringify({ cron: true, ...entry }));
}

export { BriefWorkflow } from './lib/briefJob';

export default { fetch: app.fetch, scheduled } satisfies ExportedHandler<Env>;
