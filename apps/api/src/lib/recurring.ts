import { dateFromDayNumber, dayNumber } from '@rise/shared/networth';
import {
  advanceHandAdded,
  advanceManualRule,
  amountOn,
  cashMovements,
  chargeFlags,
  seriesRadar,
  detectSemimonthly,
  detectSeries,
  detectVariableBill,
  latestByAccount,
  missState,
  surplusSuggestions,
  typicalPostDay,
  type AccountOccurrence,
  type ProofRow,
  type DetectedSeries,
  type VariableBill,
} from '@rise/shared/recurring';
import {
  advanceManualRuleStmt,
  changeOf,
  getUser,
  listAccounts,
  listManualRules,
  listOccurrences,
  listDetectedStatuses,
  manualRuleMerchants,
  replaceSuggestionsStmts,
  replaceVariableBillsStmts,
  setChargeFlagStmt,
  setSeriesRadarStmt,
  setSeriesStatusStmt,
  setTypicalPostDayStmt,
  upsertSeriesStmt,
  type UserId,
} from '../db';
import { cashAccountsOf } from './cashToPayday';

/** Far enough back to see an annual charge three times. */
export const LOOKBACK_DAYS = 3 * 366 + 8;

/**
 * Re-detect every merchant's series (SPEC §7), feed `typical_post_day` (per category, the
 * day of its largest monthly bill), and rebuild the Surplus suggestions.
 */
export async function refreshRecurring(db: D1Database, userId: UserId, today: string) {
  const from = dateFromDayNumber(dayNumber(today) - LOOKBACK_DAYS);
  const [withTransfers, manual, manualMerchants, user, accounts, existing] = await Promise.all([
    listOccurrences(userId, db, from),
    listManualRules(userId, db),
    manualRuleMerchants(userId, db),
    getUser(userId, db),
    listAccounts(userId, db),
    listDetectedStatuses(userId, db),
  ]);
  // Spending and income only: a transfer is never a bill, a paycheck, or a budget series.
  const byMerchant = new Map<string, AccountOccurrence[]>();
  for (const [merchant, occ] of withTransfers) {
    const spent = occ.filter((o) => !o.isTransfer);
    if (spent.length > 0) byMerchant.set(merchant, spent);
  }
  const latest = latestByAccount(byMerchant);
  // A miss is only clay when it's knowable and unexplained (shared/recurring/miss.ts).
  const stateOf = (
    merchant: string,
    cadence: DetectedSeries['cadence'],
    due: string,
    cents: number,
  ) =>
    missState(
      {
        merchant,
        cadence,
        nextExpectedDate: due,
        expectedAmountCents: cents,
        accountId: byMerchant.get(merchant)?.at(-1)?.accountId ?? null,
      },
      byMerchant,
      latest,
      today,
    );
  const found: [string, DetectedSeries][] = [];
  // Monthly bills whose amount changes but whose date keeps a pattern: listed on Coming up only.
  const variable: (VariableBill & { merchant: string })[] = [];
  for (const [merchant, occ] of byMerchant) {
    // A merchant the owner has tagged "Recurring Cash Withdrawal" owns its own rule — never
    // let auto-detection reassign or overwrite it, even once it naturally clears the
    // 3-occurrence bar.
    if (manualMerchants.has(merchant)) continue;
    // Semimonthly first: a true 5th/20th-style pay date is ~15 days apart, which also
    // slips inside biweekly's ±4-day tolerance — but biweekly's fixed 14-day step drifts
    // off the real anchor days over time, so a genuine semimonthly fit wins the tie.
    const s = detectSemimonthly(occ, today) ?? detectSeries(occ, today);
    if (s) found.push([merchant, s]);
    else {
      const v = detectVariableBill(occ, today);
      if (v) variable.push({ ...v, merchant });
    }
  }
  const billDay = new Map<string, { day: number; size: number }>();
  for (const [, s] of found) {
    const day = typicalPostDay(s);
    if (day === null || !s.categoryId) continue;
    const size = Math.abs(s.expectedAmountCents);
    const prev = billDay.get(s.categoryId);
    if (!prev || size > prev.size) billDay.set(s.categoryId, { day, size });
  }
  const cashIds = user ? new Set(cashAccountsOf(user.settings, accounts).map((a) => a.id)) : null;
  const cardIds = new Set(accounts.filter((a) => a.kind === 'credit').map((a) => a.id));
  // What proves a hand-added schedule: real cash movements nothing else claims (a tagged
  // schedule's own merchant, or another hand-added schedule's proof).
  const proofRows: ProofRow[] = cashIds
    ? [...cashMovements(withTransfers, cashIds, cardIds)].flatMap(([merchant, occ]) =>
        manualMerchants.has(merchant)
          ? []
          : occ.map((o) => ({
              key: o.id ?? `${merchant}|${o.date}|${o.amountCents}|${o.accountId}`,
              date: o.date,
              amountCents: o.amountCents,
            })),
      )
    : [];
  const claimed = new Set<string>();
  // Earliest due date first, so the oldest owed schedule takes the earliest row.
  const handAddedOrder = manual
    .filter((r) => r.label != null)
    .sort((a, b) => a.next_expected_date.localeCompare(b.next_expected_date));
  const handAddedNext = new Map<string, string>();
  for (const r of handAddedOrder) {
    const res = advanceHandAdded(
      {
        cadence: r.cadence as DetectedSeries['cadence'],
        anchorDays: r.anchor_days ? (JSON.parse(r.anchor_days) as [number, number]) : null,
        amountCents: amountOn(r.expected_amount_cents, changeOf(r), r.next_expected_date),
        nextExpectedDate: r.next_expected_date,
      },
      proofRows,
      claimed,
      today,
    );
    if (res.claimedKey) claimed.add(res.claimedKey);
    handAddedNext.set(r.id, res.nextExpectedDate);
  }
  const manualUpdates = manual.map((r) => {
    const anchorDays = r.anchor_days ? (JSON.parse(r.anchor_days) as [number, number]) : null;
    const cadence = r.cadence as DetectedSeries['cadence'];
    // Hand-added: no merchant to wait on, so it moves on only with proof (a matching cash
    // movement), never with the calendar alone: a bill nobody saw leave stays owed.
    const advanced =
      r.label != null
        ? {
            nextExpectedDate: handAddedNext.get(r.id) ?? r.next_expected_date,
            status: 'active' as const,
          }
        : advanceManualRule(
            {
              cadence,
              anchorDays,
              // A paycheck due after a pending change is matched against its new amount.
              expectedAmountCents: amountOn(
                r.expected_amount_cents,
                changeOf(r),
                r.next_expected_date,
              ),
              nextExpectedDate: r.next_expected_date,
            },
            // Transfers included: a savings or loan transfer confirms its rule like a bill does.
            withTransfers.get(r.merchant_normalized) ?? [],
            today,
          );
    return advanceManualRuleStmt(
      userId,
      db,
      r.id,
      advanced.nextExpectedDate,
      advanced.status,
      'anchorDays' in advanced ? advanced.anchorDays : null,
    );
  });
  const suggestions =
    user && cashIds
      ? surplusSuggestions(
          cashMovements(withTransfers, cashIds, cardIds),
          cashIds,
          new Set([
            ...manualMerchants,
            ...user.settings.dismissedPayMerchants.map((d) => d.merchant),
          ]),
          today,
        )
      : [];
  // Quiet flags on new charges (SPEC §8.1): compared against each merchant's own history.
  const flags = [...byMerchant.values()].flatMap((occ) => [
    ...chargeFlags(
      occ.flatMap((o) =>
        o.id
          ? [
              {
                id: o.id,
                date: o.date,
                amountCents: o.amountCents,
                accountId: o.accountId,
                needsReview: o.needsReview ?? false,
              },
            ]
          : [],
      ),
      today,
    ),
  ]);
  // A series that no longer fits keeps its last prediction; only its status moves on.
  const detected = new Set(found.map(([merchant]) => merchant));
  const stale = existing.flatMap((r) => {
    if (r.source !== 'detected' || r.status === 'ended' || !r.next_expected_date) return [];
    if (detected.has(r.merchant_normalized)) return [];
    // A price hike or a double charge is exactly what stops a series fitting for a while, so
    // the radar reads every known series' own charges, not only the ones detected this time.
    const radar = seriesRadar(byMerchant.get(r.merchant_normalized) ?? [], r.cadence, today);
    const radarStmt =
      radar.previousAmountCents === r.previous_amount_cents &&
      radar.priceChangedOn === r.price_changed_on &&
      radar.doubleChargedOn === r.double_charged_on
        ? []
        : [setSeriesRadarStmt(userId, db, r.id, radar)];
    const next = stateOf(
      r.merchant_normalized,
      r.cadence,
      r.next_expected_date,
      r.expected_amount_cents,
    );
    return [
      ...radarStmt,
      ...(next === r.status ? [] : [setSeriesStatusStmt(userId, db, r.id, next)]),
    ];
  });
  await db.batch([
    ...found.map(([merchant, s]) =>
      upsertSeriesStmt(userId, db, merchant, {
        ...s,
        status: stateOf(merchant, s.cadence, s.nextExpectedDate, s.expectedAmountCents),
        ...seriesRadar(byMerchant.get(merchant) ?? [], s.cadence, today),
      }),
    ),
    ...flags.map(([id, flag]) => setChargeFlagStmt(userId, db, id, flag)),
    ...manualUpdates,
    ...stale,
    ...[...billDay].map(([categoryId, b]) => setTypicalPostDayStmt(userId, db, categoryId, b.day)),
    ...replaceSuggestionsStmts(userId, db, suggestions),
    ...replaceVariableBillsStmts(userId, db, variable),
  ]);
  return found.length;
}
