import {
  decideHomeValue,
  formatPropertyAddress,
  needsScheduledRefresh,
  parseAvmPrice,
  refreshAllowed,
} from '@rise/shared/homevalue';
import { UserSettings, type HomeValueAuto } from '@rise/shared/schemas';
import {
  getAccount,
  getUser,
  insertActivityStmt,
  putSnapshotStmts,
  updateSettingsStmt,
  type UserId,
} from '../db';
import type { Env } from '../env';
import { localToday } from './dates';

const AVM_URL = 'https://api.rentcast.io/v1/avm/value';

export type HomeValueOutcome = HomeValueAuto['last'] extends infer L
  ? L extends { outcome: infer O }
    ? O
    : never
  : never;

/**
 * Asks the valuation service for the home's value and writes it to the owner's home value
 * account (a manual account, chosen on the Mortgage page). A reply far from the current value
 * is held for the owner instead of applied. Every failure keeps the last value and is recorded
 * in settings and the activity log; none throws, and the request, address and key are never
 * logged or returned. Reuses existing db functions only (no new SQL).
 */
export async function refreshHomeValue(
  db: D1Database,
  env: Pick<Env, 'RENTCAST_API_KEY'>,
  userId: UserId,
  now: Date,
  fetcher: typeof fetch = fetch,
): Promise<{ outcome: HomeValueOutcome; message: string }> {
  const started = Date.now();
  const user = await getUser(userId, db);
  if (!user) return { outcome: 'failed', message: 'No user' };
  const hv = user.settings.homeValue;
  const todayUtc = now.toISOString().slice(0, 10);
  const accountId = user.settings.debt?.homeValueAccountId ?? null;
  const account = accountId ? await getAccount(userId, db, accountId) : null;

  const finish = async (
    outcome: HomeValueOutcome,
    message: string,
    o: { called: boolean; valueCents?: number | null; apply?: number; hold?: number } = {
      called: false,
    },
  ) => {
    const prev = account?.balanceCents ?? null;
    const next: HomeValueAuto = {
      ...hv,
      calls: o.called ? [...hv.calls, todayUtc].slice(-60) : hv.calls,
      last: { at: now.toISOString(), outcome, valueCents: o.valueCents ?? null, message },
      held: o.hold !== undefined ? { valueCents: o.hold, at: now.toISOString() } : hv.held,
      lastOkMonth:
        outcome === 'updated' || outcome === 'unchanged' ? todayUtc.slice(0, 7) : hv.lastOkMonth,
    };
    if (outcome === 'updated') next.held = null;
    const stmts = [
      updateSettingsStmt(userId, db, UserSettings.parse({ ...user.settings, homeValue: next })),
    ];
    if (o.apply !== undefined && account) {
      stmts.push(
        ...putSnapshotStmts(userId, db, account.id, {
          asOf: localToday(user.timezone, now),
          balanceCents: o.apply,
          source: 'manual',
        }),
      );
    }
    // A repeat of the same no-request failure (missing key, no account) is logged once.
    const repeat = !o.called && hv.last?.outcome === 'failed' && hv.last.message === message;
    if (!repeat) {
      stmts.push(
        insertActivityStmt(userId, db, {
          entity: 'home_value',
          entityId: account?.id ?? null,
          action: `refresh_${outcome}`,
          status: outcome === 'failed' ? 500 : 200,
          ms: Date.now() - started,
          changes: { message, fromCents: prev, toCents: o.valueCents ?? null },
        }),
      );
    }
    await db.batch(stmts);
    return { outcome, message };
  };

  try {
    const address = formatPropertyAddress(hv);
    if (!address)
      return await finish('failed', 'Add the street, city, state and ZIP of the property');
    if (!account || account.archivedAt || account.source !== 'manual')
      return await finish('failed', 'Choose a manual home value account on the Mortgage page');
    const apiKey = env.RENTCAST_API_KEY?.trim();
    if (!apiKey) return await finish('failed', 'RENTCAST_API_KEY is not set');
    if (!refreshAllowed(hv.calls, todayUtc))
      return await finish('failed', 'Monthly limit of 50 requests reached; value kept');

    const url = `${AVM_URL}?${new URLSearchParams({ address })}`;
    let res: Response;
    try {
      res = await fetcher(url, {
        headers: { 'X-Api-Key': apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return await finish('failed', 'Could not reach the valuation service; value kept', {
        called: true,
      });
    }
    // A rejected key never reaches the account's usage, so it doesn't count against the cap.
    if (res.status === 401 || res.status === 403)
      return await finish('failed', 'Key rejected: check the RENTCAST_API_KEY secret; value kept');
    if (res.status === 404)
      return await finish('failed', 'Property not found: check the address; value kept', {
        called: true,
      });
    if (!res.ok)
      return await finish('failed', `Valuation service answered ${res.status}; value kept`, {
        called: true,
      });
    const cents = parseAvmPrice(await res.json().catch(() => null));
    if (cents === null)
      return await finish('failed', 'No usable value in the reply; value kept', { called: true });

    const decision = decideHomeValue(account.balanceCents, cents);
    if (decision === 'hold')
      return await finish('held', 'Value moved a lot; waiting for your OK', {
        called: true,
        valueCents: cents,
        hold: cents,
      });
    return await finish(
      decision === 'apply' ? 'updated' : 'unchanged',
      decision === 'apply' ? 'Updated' : 'Same as before',
      { called: true, valueCents: cents, ...(decision === 'apply' ? { apply: cents } : {}) },
    );
  } catch (e) {
    // Never let the refresh fail what it runs inside (nightly housekeeping).
    return { outcome: 'failed', message: e instanceof Error ? e.message.slice(0, 120) : 'Failed' };
  }
}

/** The owner's answer to a held value: apply it, or drop it. */
export async function answerHeldHomeValue(
  db: D1Database,
  userId: UserId,
  accept: boolean,
  now: Date,
): Promise<boolean> {
  const user = await getUser(userId, db);
  const hv = user?.settings.homeValue;
  if (!user || !hv?.held) return false;
  const accountId = user.settings.debt?.homeValueAccountId ?? null;
  const account = accountId ? await getAccount(userId, db, accountId) : null;
  if (accept && (!account || account.source !== 'manual')) return false;
  const next: HomeValueAuto = {
    ...hv,
    held: null,
    lastOkMonth: accept ? now.toISOString().slice(0, 7) : hv.lastOkMonth,
    last: {
      at: now.toISOString(),
      outcome: accept ? 'updated' : 'unchanged',
      valueCents: hv.held.valueCents,
      message: accept ? 'Updated after your OK' : 'Kept your value',
    },
  };
  await db.batch([
    updateSettingsStmt(userId, db, UserSettings.parse({ ...user.settings, homeValue: next })),
    ...(accept && account
      ? putSnapshotStmts(userId, db, account.id, {
          asOf: localToday(user.timezone, now),
          balanceCents: hv.held.valueCents,
          source: 'manual',
        })
      : []),
    insertActivityStmt(userId, db, {
      entity: 'home_value',
      entityId: account?.id ?? null,
      action: accept ? 'held_applied' : 'held_dropped',
      status: 200,
      ms: 0,
      changes: { fromCents: account?.balanceCents ?? null, toCents: hv.held.valueCents },
    }),
  ]);
  return true;
}

/** Nightly: ask on the 5th, 10th, 15th, 20th, 25th and last day of the month, within the cap. */
export async function homeValueNightly(
  db: D1Database,
  env: Env,
  userId: UserId,
  now: Date,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const user = await getUser(userId, db);
  if (!user) return;
  const hv = user.settings.homeValue;
  if (!needsScheduledRefresh(hv, now.toISOString().slice(0, 10))) return;
  await refreshHomeValue(db, env, userId, now, fetcher);
}
