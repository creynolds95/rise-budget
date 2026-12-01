import { merchantName } from '@rise/shared/categorize';
import {
  balanceOverdue,
  overdueByBusinessDay,
  notices,
  SURPLUS_NEGATIVE_KEY,
  toSend,
  type Notice,
  type NoticeInputs,
} from '@rise/shared/recurring';
import {
  BRIEF_NOTES_PATH,
  briefNotesPrompt,
  firstSentence,
  parseNarrative,
} from '@rise/shared/report';
import { PUSH_DEFAULTS, type PushSettings } from '@rise/shared/schemas';
import {
  clearSentKey,
  deletePushSubscription,
  flaggedForReview,
  getUser,
  getReportRow,
  getVapid,
  latestBalanceMoves,
  listAccounts,
  listManualRules,
  listPushSubscriptions,
  listSeries,
  listSyncRuns,
  recentDeposits,
  recentIncome,
  markSentStmts,
  reviewCount,
  saveVapid,
  sentKeys,
  weekSummary,
} from '../db';
import type { UserId } from '../db/util';
import { balanceAsOfOf, buildCashToPaydayProjection, cashAccountsOf } from './cashToPayday';
import { localToday } from './dates';
import { generateVapidKeys, sendPush, type VapidKeys } from './webpush';

/** Push notifications (SPEC §8.2): what's new since the last run, to every device signed up. */

/** The sender's keys, made on first use and kept for good. */
export async function vapidKeys(userId: UserId, db: D1Database): Promise<VapidKeys> {
  const have = await getVapid(userId, db);
  if (have) return have;
  await saveVapid(userId, db, await generateVapidKeys());
  return (await getVapid(userId, db)) as VapidKeys;
}

const shiftDay = (day: string, by: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);

type PushUser = NonNullable<Awaited<ReturnType<typeof getUser>>>;

/** Surplus's lowest point when it is under zero; null when fine. Only worked out when wanted. */
async function surplusShortfall(
  userId: UserId,
  db: D1Database,
  user: PushUser,
  today: string,
): Promise<{ shortfallCents: number; date: string } | null> {
  const accounts = await listAccounts(userId, db);
  const { cushionCents, dismissedPayMerchants } = user.settings;
  const cash = cashAccountsOf(user.settings, accounts);
  const start = cash.reduce((sum, a) => sum + a.balanceCents, 0);
  const p = await buildCashToPaydayProjection(
    db,
    userId,
    today,
    start,
    cushionCents,
    dismissedPayMerchants.map((d) => d.merchant),
    cash.map((a) => a.id),
    balanceAsOfOf(cash, user.timezone),
  );
  return p.freeToMoveCents < 0
    ? { shortfallCents: -p.freeToMoveCents, date: p.lowestPoint.date }
    : null;
}

/** How far back a deposit or balance move still counts as new. */
const MONEY_IN_DAYS = 3;

/** Paychecks, deposits to chosen accounts and balance moves: only what the owner switched on. */
async function moneyIn(
  userId: UserId,
  db: D1Database,
  user: PushUser,
  prefs: PushSettings,
  from: string,
): Promise<Pick<NoticeInputs, 'paychecks' | 'deposits' | 'balanceMoves' | 'minCents'>> {
  const { minCents, accounts: picked } = user.settings.balanceAlerts;
  const wantDeposits = picked.filter((p) => p.mode === 'deposits').map((p) => p.accountId);
  const wantBalance = new Set(picked.filter((p) => p.mode === 'balance').map((p) => p.accountId));
  const anyAccounts = picked.length > 0 || prefs.manualLoan;
  const all = anyAccounts ? await listAccounts(userId, db) : [];
  const live = new Map(all.filter((a) => !a.archivedAt).map((a) => [a.id, a]));
  const loans = prefs.manualLoan
    ? [...live.values()].filter((a) => a.kind === 'loan' && a.source === 'manual')
    : [];
  const balanceIds = [...new Set([...wantBalance, ...loans.map((a) => a.id)])].filter((id) =>
    live.has(id),
  );
  const [paychecks, deposits, moves] = await Promise.all([
    prefs.paycheck ? recentIncome(userId, db, from) : [],
    recentDeposits(
      userId,
      db,
      wantDeposits.filter((id) => live.has(id)),
      from,
    ),
    latestBalanceMoves(userId, db, balanceIds),
  ]);
  return {
    minCents,
    paychecks,
    deposits,
    balanceMoves: moves
      .filter((m) => m.asOf >= from && m.deltaCents > 0)
      .map((m) => {
        const a = live.get(m.accountId);
        return {
          ...m,
          account: a?.name ?? '',
          debt: a?.kind === 'loan' || a?.kind === 'credit',
          manualLoan: a?.kind === 'loan' && a.source === 'manual' && !wantBalance.has(m.accountId),
        };
      }),
  };
}

async function gather(
  userId: UserId,
  db: D1Database,
  user: PushUser,
  today: string,
  prefs: PushSettings,
  runId?: string,
): Promise<NoticeInputs & { surplusChecked: boolean }> {
  const [series, flags, runs, rules] = await Promise.all([
    listSeries(userId, db),
    flaggedForReview(userId, db),
    listSyncRuns(userId, db, 1),
    listManualRules(userId, db),
  ]);
  const last = runs[0];
  const errors = last?.error_json ? (JSON.parse(last.error_json) as { message: string }[]) : [];
  const trouble =
    last && (last.status === 'failed' || errors.length > 0)
      ? (errors[0]?.message ?? 'The last sync failed.').slice(0, 160)
      : null;
  // The recap goes out on Sunday, over the seven days before it.
  const sunday = new Date(`${today}T00:00:00Z`).getUTCDay() === 0;
  const week = sunday
    ? await weekSummary(userId, db, shiftDay(today, -7), shiftDay(today, -1))
    : null;
  const surplusChecked = prefs.surplusNegative;
  const [surplusNegative, toReview, money] = await Promise.all([
    surplusChecked ? surplusShortfall(userId, db, user, today) : null,
    prefs.toReview ? reviewCount(userId, db) : 0,
    moneyIn(userId, db, user, prefs, shiftDay(today, -MONEY_IN_DAYS)),
  ]);
  return {
    ...money,
    surplusChecked,
    surplusNegative,
    review: prefs.toReview && runId ? { runId, count: toReview } : null,
    series: series.map((s) => ({
      ...s,
      name: merchantName({ merchantNormalized: s.merchantNormalized }),
    })),
    flags,
    // Bills only: a paycheck the balance shows early is good news nobody needs pushed.
    inBalance: rules.flatMap((r) =>
      r.balance_seen_due && r.balance_seen_on && r.expected_amount_cents > 0
        ? [
            {
              id: r.id,
              name: r.label ?? merchantName({ merchantNormalized: r.merchant_normalized }),
              amountCents: r.expected_amount_cents,
              dueOn: r.balance_seen_due,
              seenOn: r.balance_seen_on,
              overdue: balanceOverdue(r.balance_seen_on, r.balance_lag_days, today),
              twice: r.balance_seen_twice === 1,
            },
          ]
        : [],
    ),
    // A hand-added bill nobody saw leave: counted in Surplus until proof or "Mark paid".
    owed: rules.flatMap((r) =>
      r.label != null &&
      r.expected_amount_cents > 0 &&
      !r.balance_seen_due &&
      overdueByBusinessDay(r.next_expected_date, today)
        ? [
            {
              id: r.id,
              name: r.label,
              amountCents: r.expected_amount_cents,
              dueOn: r.next_expected_date,
            },
          ]
        : [],
    ),
    // Keyed on the message, so the same trouble is told once however many runs it lasts.
    bankTrouble: trouble ? { key: trouble, message: trouble } : null,
    recap: week ? { weekOf: today, ...week } : null,
  };
}

const ALL_ON = Object.fromEntries(Object.keys(PUSH_DEFAULTS).map((k) => [k, true])) as PushSettings;

/**
 * Mark everything that would be told today as told, without sending: a device signing up
 * hears about what happens next, not a backlog.
 */
export async function markCurrentAsSent(userId: UserId, db: D1Database, now: Date): Promise<void> {
  const user = await getUser(userId, db);
  if (!user) return;
  const all = notices(
    await gather(userId, db, user, localToday(user.timezone, now), ALL_ON),
    ALL_ON,
  );
  const sent = await sentKeys(
    userId,
    db,
    all.map((n) => n.key),
  );
  const { mark } = toSend(all, sent);
  if (mark.length > 0) await db.batch(markSentStmts(userId, db, mark));
}

/** Send one notice to every device; drop the ones the browser has unsubscribed. */
export async function deliver(
  userId: UserId,
  db: D1Database,
  notice: Pick<Notice, 'title' | 'body' | 'url'>,
  now: Date,
  badge?: number,
): Promise<number> {
  const [subs, keys, user] = await Promise.all([
    listPushSubscriptions(userId, db),
    vapidKeys(userId, db),
    getUser(userId, db),
  ]);
  if (!user) return 0;
  const payload = JSON.stringify(badge === undefined ? notice : { ...notice, badge });
  let sent = 0;
  for (const s of subs) {
    const outcome = await sendPush(keys, s, payload, `mailto:${user.email}`, now).catch(
      () => 'failed' as const,
    );
    if (outcome === 'gone') await deletePushSubscription(userId, db, s.endpoint);
    if (outcome === 'sent') sent++;
  }
  return sent;
}

/** After each cron sync: work out what's new, send up to five, remember all of it. */
export async function runPush(
  userId: UserId,
  db: D1Database,
  now: Date,
  newRunId?: string,
): Promise<{ sent: number; notices: number }> {
  const subs = await listPushSubscriptions(userId, db);
  if (subs.length === 0) return { sent: 0, notices: 0 };
  const user = await getUser(userId, db);
  if (!user) return { sent: 0, notices: 0 };
  // A kind hidden in the app (SPEC §8.1) never pushes either.
  const { push, alerts } = user.settings;
  const prefs: PushSettings = {
    ...push,
    priceUp: push.priceUp && alerts.priceUp,
    doubleCharge: push.doubleCharge && alerts.doubleCharge,
    duplicate: push.duplicate && alerts.duplicate,
    unusual: push.unusual && alerts.unusual,
    firstTime: push.firstTime && alerts.firstTime,
  };
  const inputs = await gather(userId, db, user, localToday(user.timezone, now), prefs, newRunId);
  // Recovered: the next dip is a new one and may be told again.
  if (inputs.surplusChecked && !inputs.surplusNegative)
    await clearSentKey(userId, db, SURPLUS_NEGATIVE_KEY);
  const all = notices(inputs, prefs);
  const { send, mark } = toSend(
    all,
    await sentKeys(
      userId,
      db,
      all.map((n) => n.key),
    ),
  );
  // Remembered before sending: a failure part-way never repeats a notice on the next run.
  if (mark.length > 0) await db.batch(markSentStmts(userId, db, mark));
  let sent = 0;
  for (const n of send) sent += await deliver(userId, db, n, now, inputs.review?.count);
  sent += await notifyBriefNotes(userId, db, user, now).catch(() => 0);
  return { sent, notices: send.length };
}

/** From this local hour on the last day, the evening sync asks about notes for the Brief. */
const BRIEF_NOTES_HOUR = 17;

/**
 * Last day of the month, evening: "Any notes for your Monthly Brief?" Once per month (remembered
 * like any other notice), skipped when a kept note already covers the month. Opens the notes box.
 */
export async function notifyBriefNotes(
  userId: UserId,
  db: D1Database,
  user: PushUser,
  now: Date,
): Promise<number> {
  const { alerts, push, monthlyReport } = user.settings;
  if (!alerts.monthlyReport || !push.monthlyReport) return 0;
  const hour = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: user.timezone,
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(now),
  );
  if (hour < BRIEF_NOTES_HOUR) return 0;
  const month = briefNotesPrompt(localToday(user.timezone, now), monthlyReport.lifeNotes);
  if (!month) return 0;
  const key = `brief-notes:${month}`;
  if ((await sentKeys(userId, db, [key])).has(key)) return 0;
  // Remembered before sending: a failure part-way never repeats the nudge.
  await db.batch(markSentStmts(userId, db, [key]));
  const name = LONG_MONTHS[Number(month.slice(5, 7)) - 1] ?? month;
  return deliver(
    userId,
    db,
    {
      title: 'Any notes for your Monthly Brief?',
      body: `Explain any odd expenses in ${name} before it is written.`,
      url: BRIEF_NOTES_PATH,
    },
    now,
  );
}

const LONG_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/**
 * "Your October Monthly Brief is ready", with the story's opening sentence, to every device.
 * Only for a brief that has a written story (a figures-only brief has no sentence to show),
 * and only while both the Alerts switch and the push switch for it are on. Called once, by the
 * run that wrote the brief, so it never repeats; a manual "Run again" does not call it.
 */
export async function notifyBriefReady(
  userId: UserId,
  db: D1Database,
  month: string,
  now: Date,
): Promise<number> {
  const user = await getUser(userId, db);
  if (!user || !user.settings.alerts.monthlyReport || !user.settings.push.monthlyReport) return 0;
  const row = await getReportRow(userId, db, month);
  const line = firstSentence(parseNarrative(row?.narrative_json ?? 'null')?.summary ?? '');
  if (!line) return 0;
  const name = LONG_MONTHS[Number(month.slice(5, 7)) - 1] ?? month;
  return deliver(
    userId,
    db,
    { title: `Your ${name} Monthly Brief is ready`, body: line, url: `/monthly?m=${month}` },
    now,
  );
}
