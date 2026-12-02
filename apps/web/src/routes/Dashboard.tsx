import { Loading } from '../components/Pending';
import type { RecurringSeries } from '@rise/shared/schemas';
import { merchantName } from '../lib/merchant';
import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { DashboardTile } from '@rise/shared/schemas';
import { Link, useNavigate } from 'react-router';
import { NetWorthSection } from './Accounts';
import { nextPayday, surplusTone } from '../lib/surplus';
import { SummaryCard } from './Budget';
import { SpendingSection, WhereItWent } from '../components/SpendingSection';
import { HealthNotes } from '../components/HealthNotes';
import { BriefNotesNote } from '../components/BriefNotesNote';
import { ReportReadyNote } from '../components/ReportReadyNote';
import { quietInstitutions, StaleNotes } from '../components/StaleNotes';
import { MissedRow, useMissed } from '../components/MissedCharges';
import { TxnRow } from '../components/TxnRow';
import { MoneyText } from '../components/primitives/MoneyText';
import { NavRow } from '../components/primitives/Rows';
import { Skeleton } from '../components/primitives/Skeleton';
import { Icon } from '../components/primitives/Icon';
import { CustomizeDashboard } from '../components/CustomizeDashboard';
import { OneScreenDashboard, type PanelId, type TopId } from '../components/OneScreenDashboard';
import { useIsDesktop } from '../lib/media';
import {
  AccountsTile,
  DebtTile,
  InvestmentsTile,
  MortgageScheduleTile,
  MortgageYearTile,
  RetirementTile,
  SavingsTile,
} from '../components/DashboardTiles';
import {
  COMING_UP_CAP,
  COMING_UP_DAYS,
  comingUpName,
  effectiveShown,
  paidMerchants,
  tileOrder,
  upcomingBills,
  variableUpcoming,
} from '../lib/dashboard';
import { overBudgetItems } from '../lib/overBudget';
import { useHeaderActions } from '../lib/headerActions';
import { get } from '../lib/api';
import { addMonths, daysBetween, shortDate } from '../lib/dates';
import { transitionClick } from '../lib/transition';
import {
  useAccounts,
  useBackupStatus,
  useUsage,
  useCashToPayday,
  useCategories,
  useMe,
  usePeriod,
  useRecurring,
  useVariableBills,
  useSyncStatus,
  useToday,
  useTransactions,
} from '../lib/queries';
import { spreadMonths } from '../lib/spread';
import { shouldOpenWelcome, welcomeDone } from '../lib/welcome';

const RECENT_TXNS = 4;
/** Which phone block / panel tab a saved tile id stands for. */
const TOP_OF: Partial<Record<DashboardTile, TopId>> = {
  surplus: 'surplus',
  review: 'review',
  budget: 'budget',
  overBudget: 'over',
  accounts: 'accounts',
};
const PANEL_OF: Partial<Record<DashboardTile, PanelId>> = {
  spending: 'spending',
  savings: 'goals',
  mortgageYear: 'mortgage',
  retirement: 'retirement',
  debt: 'debt',
};
const OVER_COLLAPSED = 3;

/** Budget items past their limit, three at a time with the rest behind a toggle. */
function OverBudgetTile({
  items,
  names,
  month,
}: {
  items: { categoryId: string; remainingCents: number }[];
  names: Map<string, { name: string; emoji?: string | null }>;
  month: string;
}) {
  const navigate = useNavigate();
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, OVER_COLLAPSED);
  return (
    <section>
      <h2 className="type-title">Over budget</h2>
      <div className="mt-2 overflow-hidden rounded-card bg-surface px-4 shadow-soft">
        {shown.map((i) => {
          const to = `/budget/${i.categoryId}?m=${month}`;
          const c = names.get(i.categoryId);
          return (
            <Link
              key={i.categoryId}
              to={to}
              onClick={transitionClick(navigate, to)}
              className="flex min-h-12 items-center justify-between gap-3 border-b border-hairline py-3 last:border-b-0 active:bg-sage-100"
            >
              <span className="min-w-0 truncate">
                {c?.emoji ? `${c.emoji} ` : ''}
                {c?.name ?? 'Category'}
              </span>
              <MoneyText cents={i.remainingCents} tone="over" className="font-semibold" />
            </Link>
          );
        })}
        {items.length > OVER_COLLAPSED && (
          <button
            type="button"
            aria-expanded={all}
            onClick={() => setAll(!all)}
            className="flex min-h-11 w-full items-center justify-center border-t border-hairline type-label text-ink-muted active:bg-sage-100"
          >
            {all ? 'Show less' : `Show ${items.length - OVER_COLLAPSED} more`}
          </button>
        )}
      </div>
    </section>
  );
}

/** A gold call to action that disappears once there is nothing left to review. */
function ReviewRow({ to, count, what }: { to: string; count: number; what: string }) {
  const navigate = useNavigate();
  return (
    <Link
      to={to}
      onClick={transitionClick(navigate, to)}
      className="flex min-h-14 items-center rounded-card border-l-4 border-gold bg-gold-100 px-4 shadow-soft active:brightness-95"
    >
      <span className="type-body font-semibold">
        <span className="money">{count}</span> {what}
      </span>
    </Link>
  );
}

/** "This month, answered" (T41). The on-pace answer first, then what needs attention. */
export function Dashboard() {
  const navigate = useNavigate();
  const today = useToday();
  const month = today.slice(0, 7);
  const me = useMe().data;
  const period = usePeriod(month);
  const last = usePeriod(addMonths(month, -1));
  const accounts = useAccounts();
  const recurring = useRecurring();
  const variableBills = useVariableBills();
  const broken = useMissed(recurring.data);
  const surplus = useCashToPayday();
  const categories = useCategories();
  const txns = useTransactions({ sort: 'date_desc' });
  const syncStatus = useSyncStatus();
  const backups = useBackupStatus();
  const usage = useUsage();
  const [customizing, setCustomizing] = useState(false);
  const desktop = useIsDesktop();
  // A brand-new install (no accounts at all) opens the setup guide once.
  const accountCount = accounts.data?.length;
  useEffect(() => {
    if (shouldOpenWelcome(accountCount, welcomeDone())) navigate('/welcome', { replace: true });
  }, [accountCount, navigate]);
  useHeaderActions(
    <button
      type="button"
      aria-label="Customize dashboard"
      onClick={() => setCustomizing(true)}
      className="flex size-11 items-center justify-center rounded-full text-ink-muted active:bg-sage-100"
    >
      <Icon name="sliders" />
    </button>,
  );
  const queue = useQuery({
    queryKey: ['queue-count'],
    queryFn: () => get<{ count: number }>('/review/count'),
  });

  if (!period.data) {
    return (
      <Loading>
        <div className="gutter mx-auto max-w-2xl pt-6">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="mt-3 h-11 w-56" />
          <Skeleton className="mt-2 h-4 w-64" />
          <Skeleton className="mt-10 h-12 w-full" />
          <Skeleton className="mt-2 h-12 w-full" />
        </div>
      </Loading>
    );
  }
  const p = period.data;
  const t = p.totals;
  const byId = new Map((categories.data ?? []).map((c) => [c.id, c]));
  const expenseCarriedCents = p.categories.reduce((n, c) => {
    const cat = byId.get(c.categoryId);
    return c.groupKind === 'expense' && cat?.budgeted ? n + c.carriedInCents : n;
  }, 0);
  const over = overBudgetItems(p.categories, (id) => !!byId.get(id)?.budgeted);
  const catName = (id: string | null) => categories.data?.find((c) => c.id === id)?.name;
  const paid = paidMerchants(surplus.data?.schedules ?? []);
  // Surplus's own clean names for the same bills come first, then the owner's rename.
  const surplusNames = new Map(
    (surplus.data?.schedules ?? [])
      .filter((r) => r.displayName && r.displayName !== r.merchant)
      .map((r) => [r.merchant, r.displayName]),
  );
  const lineName = (s: RecurringSeries) =>
    comingUpName(
      surplusNames.get(s.merchantNormalized) ?? s.merchantDisplay,
      catName(s.categoryId),
      merchantName(s),
    );
  const plannedByCategory = new Map(p.categories.map((c) => [c.categoryId, c.plannedCents]));
  const variableLines = variableUpcoming(
    variableBills.data ?? [],
    recurring.data ?? [],
    plannedByCategory,
    (date) => date >= today && date.slice(0, 7) === month,
  ).map((v) => ({
    key: v.id,
    date: v.date,
    cents: -v.cents,
    name: comingUpName(
      surplusNames.get(v.merchantNormalized) ?? v.merchantDisplay,
      catName(v.categoryId),
      merchantName({ merchantNormalized: v.merchantNormalized }),
    ),
  }));
  const upcoming = [
    ...(recurring.data ?? [])
      .filter(
        (s: RecurringSeries) =>
          s.status !== 'ended' &&
          !paid.has(s.merchantNormalized) &&
          s.nextExpectedDate &&
          s.nextExpectedDate >= today &&
          s.nextExpectedDate.slice(0, 7) === month &&
          s.expectedAmountCents > 0,
      )
      .map((s) => ({
        key: s.id,
        date: s.nextExpectedDate ?? '',
        cents: s.expectedAmountCents,
        name: lineName(s),
      })),
    ...variableLines,
  ]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, COMING_UP_CAP);
  const recentTxns = (txns.data?.pages[0]?.items ?? []).slice(0, RECENT_TXNS);
  const reviewCount = queue.data?.count ?? 0;
  const surplusReviewCount = surplus.data?.suggestions.length ?? 0;

  const tiles: Record<DashboardTile, ReactNode> = {
    review:
      reviewCount > 0 || surplusReviewCount > 0 ? (
        <div className="flex flex-col gap-2">
          {reviewCount > 0 && (
            <ReviewRow
              to="/review"
              count={reviewCount}
              what={reviewCount === 1 ? 'transaction to review' : 'transactions to review'}
            />
          )}
          {surplusReviewCount > 0 && (
            <ReviewRow
              to="/cash-to-payday#review"
              count={surplusReviewCount}
              what="to review in Surplus"
            />
          )}
        </div>
      ) : null,
    surplus: (
      <section>
        <h2 className="type-title">Surplus</h2>
        <Link
          to="/cash-to-payday"
          onClick={transitionClick(navigate, '/cash-to-payday')}
          className="mt-1 block overflow-hidden rounded-card bg-surface p-4 shadow-soft active:bg-sage-100"
        >
          {!surplus.data ? (
            <Loading compact>
              <Skeleton className="h-11 w-40" />
            </Loading>
          ) : surplus.data.paySchedules.length === 0 ? (
            <p className="type-display text-ink-muted">Confirm your pay dates</p>
          ) : (
            <MoneyText
              cents={surplus.data.freeToMoveCents}
              tone={surplusTone(surplus.data.freeToMoveCents)}
              className="type-display"
              whole
            />
          )}
        </Link>
      </section>
    ),
    budget: (
      <section>
        <h2 className="type-title">Budget</h2>
        <div className="mt-2">
          <SummaryCard p={p} expenseCarriedCents={expenseCarriedCents} to="/budget" />
        </div>
      </section>
    ),
    overBudget: over.length > 0 ? <OverBudgetTile items={over} names={byId} month={month} /> : null,
    spending: (
      <SpendingSection month={month} spentCents={t.spentCents} elapsedDays={p.pace.elapsedDays} />
    ),
    whereItWent: (
      <WhereItWent
        month={month}
        categories={p.categories}
        lastCategories={last.data?.categories}
        names={categories.data}
      />
    ),
    transactions: (
      <section aria-labelledby="txns-h">
        <h2 id="txns-h" className="type-title">
          Transactions
        </h2>
        <div className="mt-2 overflow-hidden rounded-card bg-surface px-4 shadow-soft">
          {!txns.data ? (
            <Loading compact>
              <Skeleton className="mt-3 h-12 w-full" />
              <Skeleton className="mt-2 h-12 w-full" />
            </Loading>
          ) : recentTxns.length === 0 ? (
            <p className="py-4 text-ink-muted">No transactions yet.</p>
          ) : (
            recentTxns.map((tx) => {
              const c =
                spreadMonths(tx) > 1 || tx.splits.length === 1
                  ? byId.get(tx.splits[0]?.categoryId ?? '')
                  : undefined;
              return <TxnRow key={tx.id} t={tx} categoryEmoji={c?.emoji} from="Dashboard|/" />;
            })
          )}
        </div>
        <NavRow to="/transactions" label="Most recent" />
      </section>
    ),
    netWorth: (
      <section>
        <NetWorthSection to="/accounts" />
      </section>
    ),
    comingUp:
      upcoming.length > 0 || broken.length > 0 ? (
        <section>
          <h2 className="type-title">Coming up</h2>
          <ul className="mt-2 overflow-hidden rounded-card bg-surface px-4 shadow-soft">
            {upcoming.map((s) => (
              <li
                key={s.key}
                className="flex min-h-12 items-center justify-between border-b border-hairline py-3"
              >
                <span>
                  {s.name}
                  <span className="ml-2 type-caption text-ink-faint">{shortDate(s.date)}</span>
                </span>
                <MoneyText cents={s.cents} className="font-semibold" />
              </li>
            ))}
            {broken.map((s) => (
              <MissedRow key={s.id} s={s} today={today} all={recurring.data ?? []} />
            ))}
          </ul>
        </section>
      ) : null,
    investments: <InvestmentsTile />,
    savings: <SavingsTile />,
    retirement: <RetirementTile />,
    debt: <DebtTile />,
    mortgageSchedule: <MortgageScheduleTile />,
    mortgageYear: <MortgageYearTile />,
    accounts: <AccountsTile />,
  };
  const order = tileOrder(me?.settings.dashboard ?? null);
  const visible = order.all.filter((id) => order.shown.has(id) && tiles[id]);
  const notes = (
    <>
      <ReportReadyNote />
      <BriefNotesNote />
      <HealthNotes
        sync={syncStatus.data}
        backups={backups.data}
        today={today}
        quiet={quietInstitutions(accounts.data ?? [])}
        usage={usage.data}
        dismissible
      />
      {accounts.data && (
        <StaleNotes accounts={accounts.data} today={today} tz={me?.timezone} dismissible />
      )}
    </>
  );

  if (!desktop) {
    // Phone: one screen. The saved list decides which blocks and panel tabs show, and their
    // order within each (see lib/dashboard.ts).
    const shownIds = effectiveShown(me?.settings.dashboard ?? null, true);
    const blocks = shownIds.flatMap((t): TopId[] => {
      const id = TOP_OF[t];
      return id ? [id] : [];
    });
    const panels = shownIds.flatMap((t): PanelId[] => {
      const id = PANEL_OF[t];
      return id ? [id] : [];
    });
    return (
      <>
        <OneScreenDashboard
          blocks={blocks}
          panels={panels}
          notes={notes}
          surplus={{
            cents: surplus.data?.freeToMoveCents ?? 0,
            loaded: !!surplus.data,
            noSchedule: (surplus.data?.paySchedules.length ?? 1) === 0,
            payday: nextPayday(surplus.data?.paySchedules ?? [], today),
          }}
          reviewCount={reviewCount}
          surplusReviewCount={surplusReviewCount}
          period={p}
          expenseCarriedCents={expenseCarriedCents}
          over={over}
          comingUp={[
            ...upcomingBills(recurring.data ?? [], today, undefined, undefined, paid).map((b) => {
              const s = recurring.data?.find((r) => r.id === b.id);
              return { ...b, name: s ? lineName(s) : 'Bill' };
            }),
            ...variableUpcoming(
              variableBills.data ?? [],
              recurring.data ?? [],
              plannedByCategory,
              (date) => date >= today && daysBetween(today, date) <= COMING_UP_DAYS,
            ).map((v) => ({
              id: v.id,
              date: v.date,
              cents: v.cents,
              name: comingUpName(
                surplusNames.get(v.merchantNormalized) ?? v.merchantDisplay,
                catName(v.categoryId),
                merchantName({ merchantNormalized: v.merchantNormalized }),
              ),
            })),
          ]
            .sort((a, b) => a.date.localeCompare(b.date) || a.cents - b.cents)
            .slice(0, COMING_UP_CAP)}
          names={byId}
          month={month}
        />
        <CustomizeDashboard open={customizing} onClose={() => setCustomizing(false)} />
      </>
    );
  }

  return (
    <div className="gutter mx-auto max-w-2xl pt-6 pb-12">
      {notes}
      <div className="flex flex-col gap-8">
        {visible.map((id) => (
          <div key={id}>{tiles[id]}</div>
        ))}
      </div>
      <CustomizeDashboard open={customizing} onClose={() => setCustomizing(false)} />
    </div>
  );
}
