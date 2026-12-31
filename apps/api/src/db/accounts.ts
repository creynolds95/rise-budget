import {
  Account,
  AccountBadgeIcon,
  type AccountKind,
  type AccountSource,
  type PatchAccountBody,
} from '@rise/shared/schemas';
import { bool, newId, nowIso, type UserId } from './util';

interface AccountRow {
  id: string;
  name: string;
  nickname: string | null;
  kind: string;
  source: string;
  source_account_id: string | null;
  institution_name: string | null;
  mask: string | null;
  currency: string;
  balance_cents: number;
  include_in_net_worth: number;
  include_in_budget: number;
  expected_payment_cents: number | null;
  payment_day: number | null;
  sync_cadence_hours: number | null;
  last_synced_at: string | null;
  archived_at: string | null;
  created_at: string;
  badge_icon: string | null;
  badge_text: string | null;
  badge_bg: string | null;
  badge_fg: string | null;
}

/** A symbol, or letters + colors; a symbol since retired from the list falls back to automatic. */
function toBadge(r: AccountRow) {
  if (r.badge_icon) {
    const icon = AccountBadgeIcon.safeParse(r.badge_icon);
    return icon.success ? { icon: icon.data } : null;
  }
  return r.badge_text && r.badge_bg && r.badge_fg
    ? { text: r.badge_text, bg: r.badge_bg, fg: r.badge_fg }
    : null;
}

const toAccount = (r: AccountRow): Account =>
  Account.parse({
    id: r.id,
    name: r.nickname ?? r.name,
    nickname: r.nickname,
    originalName: r.name,
    kind: r.kind,
    source: r.source,
    sourceAccountId: r.source_account_id,
    institutionName: r.institution_name,
    mask: r.mask,
    currency: r.currency,
    balanceCents: r.balance_cents,
    includeInNetWorth: r.include_in_net_worth === 1,
    includeInBudget: r.include_in_budget === 1,
    expectedPaymentCents: r.expected_payment_cents,
    paymentDay: r.payment_day,
    syncCadenceHours: r.sync_cadence_hours,
    lastSyncedAt: r.last_synced_at,
    archivedAt: r.archived_at,
    createdAt: r.created_at,
    badge: toBadge(r),
  });

export async function listAccounts(userId: UserId, db: D1Database): Promise<Account[]> {
  const { results } = await db
    .prepare('SELECT * FROM account WHERE user_id = ?1 AND archived_at IS NULL ORDER BY kind, name')
    .bind(userId)
    .all<AccountRow>();
  return results.map(toAccount);
}

/** Includes closed accounts too — net worth history keeps them even once they leave the active list. */
export async function listAccountsForNetWorth(userId: UserId, db: D1Database): Promise<Account[]> {
  const { results } = await db
    .prepare('SELECT * FROM account WHERE user_id = ?1 ORDER BY kind, name')
    .bind(userId)
    .all<AccountRow>();
  return results.map(toAccount);
}

export async function getAccount(
  userId: UserId,
  db: D1Database,
  id: string,
): Promise<Account | null> {
  const row = await db
    .prepare('SELECT * FROM account WHERE user_id = ?1 AND id = ?2')
    .bind(userId, id)
    .first<AccountRow>();
  return row ? toAccount(row) : null;
}

export interface NewAccount {
  name: string;
  kind: AccountKind;
  source: AccountSource;
  sourceAccountId?: string | null;
  institutionName?: string | null;
  mask?: string | null;
  balanceCents?: number;
  includeInNetWorth?: boolean;
  includeInBudget?: boolean;
  expectedPaymentCents?: number | null;
  paymentDay?: number | null;
  syncCadenceHours?: number | null;
}

export async function createAccount(
  userId: UserId,
  db: D1Database,
  a: NewAccount,
): Promise<Account> {
  const id = newId();
  await db
    .prepare(
      `INSERT INTO account (id, user_id, name, kind, source, source_account_id, institution_name, mask,
         balance_cents, include_in_net_worth, include_in_budget, expected_payment_cents, payment_day,
         sync_cadence_hours, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)`,
    )
    .bind(
      id,
      userId,
      a.name,
      a.kind,
      a.source,
      a.sourceAccountId ?? null,
      a.institutionName ?? null,
      a.mask ?? null,
      a.balanceCents ?? 0,
      bool(a.includeInNetWorth ?? true),
      bool(a.includeInBudget ?? true),
      a.expectedPaymentCents ?? null,
      a.paymentDay ?? null,
      a.syncCadenceHours ?? null,
      nowIso(),
    )
    .run();
  return (await getAccount(userId, db, id)) as Account;
}

/**
 * Credit/loan balances are stored negative, everything else positive (SPEC §1.1). When an
 * account's kind crosses that boundary (e.g. a mis-typed "loan" corrected to "other"), the
 * stored sign has to flip too, or the dollar amount silently reverses meaning.
 */
export async function flipAccountSign(userId: UserId, db: D1Database, accountId: string) {
  await db.batch([
    db
      .prepare('UPDATE account SET balance_cents = -balance_cents WHERE user_id = ?1 AND id = ?2')
      .bind(userId, accountId),
    db
      .prepare(
        'UPDATE balance_snapshot SET balance_cents = -balance_cents WHERE user_id = ?1 AND account_id = ?2',
      )
      .bind(userId, accountId),
  ]);
}

/** Closes a manual account: it leaves the active list, but its snapshots keep contributing to net worth. */
export async function archiveAccount(userId: UserId, db: D1Database, accountId: string) {
  await db
    .prepare('UPDATE account SET archived_at = ?3 WHERE user_id = ?1 AND id = ?2')
    .bind(userId, accountId, nowIso())
    .run();
}

/** Detaches a synced account from SimpleFIN. Its history stays; its balance is now entered by
 *  hand. `source_account_id` stays so sync keeps recognising (and skipping) it. */
export async function convertToManual(userId: UserId, db: D1Database, accountId: string) {
  await db
    .prepare(
      "UPDATE account SET source = 'manual' WHERE user_id = ?1 AND id = ?2 AND source = 'simplefin'",
    )
    .bind(userId, accountId)
    .run();
}

export async function countAccountTransactions(
  userId: UserId,
  db: D1Database,
  accountId: string,
): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM txn WHERE user_id = ?1 AND account_id = ?2')
    .bind(userId, accountId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Erases a manual account and every balance it ever reported. Irreversible (SPEC §5.1). */
export async function deleteAccount(userId: UserId, db: D1Database, accountId: string) {
  await db.batch([
    db
      .prepare('DELETE FROM balance_snapshot WHERE user_id = ?1 AND account_id = ?2')
      .bind(userId, accountId),
    db
      .prepare('DELETE FROM txn_template WHERE user_id = ?1 AND account_id = ?2')
      .bind(userId, accountId),
    db
      .prepare(
        'DELETE FROM account WHERE user_id = ?1 AND id = ?2 /* scan-ok: foreign-key check, rare delete */',
      )
      .bind(userId, accountId),
  ]);
}

export type AccountPatch = PatchAccountBody;

const PATCH_COLUMNS: Record<Exclude<keyof AccountPatch, 'badge'>, string> = {
  name: 'name',
  nickname: 'nickname',
  kind: 'kind',
  institutionName: 'institution_name',
  includeInNetWorth: 'include_in_net_worth',
  includeInBudget: 'include_in_budget',
  expectedPaymentCents: 'expected_payment_cents',
  paymentDay: 'payment_day',
  syncCadenceHours: 'sync_cadence_hours',
};

export async function updateAccount(
  userId: UserId,
  db: D1Database,
  id: string,
  patch: AccountPatch,
): Promise<Account | null> {
  const entries: (readonly [string, unknown])[] = (
    Object.keys(PATCH_COLUMNS) as (keyof typeof PATCH_COLUMNS)[]
  )
    .filter((k) => patch[k] !== undefined)
    .map(
      (k) =>
        [
          PATCH_COLUMNS[k],
          typeof patch[k] === 'boolean' ? bool(patch[k] as boolean) : patch[k],
        ] as const,
    );
  // The badge's columns move together; a symbol and letters never coexist, and null clears all.
  if (patch.badge !== undefined) {
    const b = patch.badge;
    entries.push(
      ['badge_icon', b && 'icon' in b ? b.icon : null],
      ['badge_text', b && 'text' in b ? b.text : null],
      ['badge_bg', b && 'bg' in b ? b.bg.toLowerCase() : null],
      ['badge_fg', b && 'fg' in b ? b.fg.toLowerCase() : null],
    );
  }
  if (entries.length > 0) {
    const sets = entries.map(([col], i) => `${col} = ?${i + 3}`).join(', ');
    await db
      .prepare(`UPDATE account SET ${sets} WHERE user_id = ?1 AND id = ?2`)
      .bind(userId, id, ...entries.map(([, v]) => v ?? null))
      .run();
  }
  return getAccount(userId, db, id);
}

// ── balance snapshots ─────────────────────────────────────────────────────────

export interface SnapshotRow {
  account_id: string;
  as_of: string;
  balance_cents: number;
}

/** Upsert on (account, date). If it is the newest snapshot, it becomes the current balance. */
export async function putSnapshot(
  userId: UserId,
  db: D1Database,
  accountId: string,
  s: { asOf: string; balanceCents: number; source: 'manual' | 'sync' },
): Promise<void> {
  await db.batch(putSnapshotStmts(userId, db, accountId, s));
}

/** A snapshot, and the account's current balance if this is its latest one. */
export function putSnapshotStmts(
  userId: UserId,
  db: D1Database,
  accountId: string,
  s: { asOf: string; balanceCents: number; source: 'manual' | 'sync' },
): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `INSERT INTO balance_snapshot (id, user_id, account_id, as_of, balance_cents, source, created_at)
         SELECT ?3, ?1, ?2, ?4, ?5, ?6, ?7 WHERE EXISTS (SELECT 1 FROM account WHERE user_id = ?1 AND id = ?2)
         ON CONFLICT(account_id, as_of) DO UPDATE SET balance_cents = excluded.balance_cents, source = excluded.source
         WHERE balance_snapshot.user_id = ?1`,
      )
      .bind(userId, accountId, newId(), s.asOf, s.balanceCents, s.source, nowIso()),
    db
      .prepare(
        `UPDATE account SET balance_cents = ?3 WHERE user_id = ?1 AND id = ?2
         AND NOT EXISTS (SELECT 1 FROM balance_snapshot WHERE user_id = ?1 AND account_id = ?2 AND as_of > ?4)`,
      )
      .bind(userId, accountId, s.balanceCents, s.asOf),
  ];
}

/** Removes one dated balance, then re-points the current balance at the newest one left.
 *  The last remaining balance is never removed: an account always has a reported value. */
export async function deleteSnapshot(
  userId: UserId,
  db: D1Database,
  accountId: string,
  asOf: string,
): Promise<boolean> {
  const [del] = await db.batch([
    db
      .prepare(
        `DELETE FROM balance_snapshot WHERE user_id = ?1 AND account_id = ?2 AND as_of = ?3
         AND EXISTS (SELECT 1 FROM balance_snapshot o
                     WHERE o.user_id = ?1 AND o.account_id = ?2 AND o.as_of <> ?3)`,
      )
      .bind(userId, accountId, asOf),
    db
      .prepare(
        `UPDATE account SET balance_cents = COALESCE(
           (SELECT b.balance_cents FROM balance_snapshot b
            WHERE b.user_id = ?1 AND b.account_id = ?2 ORDER BY b.as_of DESC LIMIT 1),
           balance_cents)
         WHERE user_id = ?1 AND id = ?2`,
      )
      .bind(userId, accountId),
  ]);
  return (del?.meta.changes ?? 0) > 0;
}

export async function listSnapshots(
  userId: UserId,
  db: D1Database,
  opts: { accountId?: string; from?: string; to?: string } = {},
): Promise<SnapshotRow[]> {
  // With `from`, each account's history starts at its last balance on or before that day:
  // enough to hold or interpolate the first days, without reading years of daily snapshots.
  // Driven per account so each read is a range on (account_id, as_of).
  const { results } = await db
    .prepare(
      `SELECT b.account_id, b.as_of, b.balance_cents FROM account a
       JOIN balance_snapshot b ON b.account_id = a.id
       WHERE a.user_id = ?1 AND b.user_id = ?1 AND (?2 IS NULL OR a.id = ?2)
         AND b.as_of <= COALESCE(?3, '9999-12-31')
         AND b.as_of >= COALESCE(
           (SELECT MAX(p.as_of) FROM balance_snapshot p WHERE p.account_id = a.id AND p.as_of <= ?4),
           ?4, '')
       ORDER BY b.account_id, b.as_of`,
    )
    .bind(userId, opts.accountId ?? null, opts.to ?? null, opts.from ?? null)
    .all<SnapshotRow>();
  return results;
}

/** One account's dated balances from `from` on, oldest first. */
export async function snapshotsSince(
  userId: UserId,
  db: D1Database,
  accountId: string,
  from: string,
): Promise<{ asOf: string; balanceCents: number }[]> {
  const { results } = await db
    .prepare(
      `SELECT as_of AS asOf, balance_cents AS balanceCents FROM balance_snapshot
       WHERE user_id = ?1 AND account_id = ?2 AND as_of >= ?3 ORDER BY as_of`,
    )
    .bind(userId, accountId, from)
    .all<{ asOf: string; balanceCents: number }>();
  return results;
}
