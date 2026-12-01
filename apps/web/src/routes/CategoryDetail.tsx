import { applyTolerance } from '@rise/shared/budget';
import { Loading } from '../components/Pending';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { CategoryEditSheet } from '../components/CategoryEditSheet';
import { usePlanFlow } from '../components/PlanFlow';
import {
  FundCategorySheet,
  removeAssignment,
  type Withdrawal,
} from '../components/FundCategorySheet';
import { TxnRow } from '../components/TxnRow';
import { DetailPage } from '../components/detail/DetailPage';
import { Button } from '../components/primitives/Button';
import { MoneyText } from '../components/primitives/MoneyText';
import { ValueRow } from '../components/primitives/Rows';
import { IconButton } from '../components/primitives/Icon';
import { FillBar } from '../components/primitives/FillBar';
import { Rail } from '../components/primitives/Rail';
import { Sheet } from '../components/primitives/Sheet';
import { Skeleton } from '../components/primitives/Skeleton';
import { ApiError, api, get } from '../lib/api';
import { earnedBars, yearBars, type MonthSpend } from '../lib/plan';
import { monthName, shortDate } from '../lib/dates';
import { formatCents } from '../lib/money';
import { backFrom } from '../lib/nav';
import {
  useCategories,
  useGroups,
  useInvalidateMoney,
  usePeriod,
  useSavingsAssignments,
  useToday,
  useTransactions,
} from '../lib/queries';

/** Switches the month on screen by rewriting `?m=`, keeping every other param. */
function useMonthPicker() {
  const [, setParams] = useSearchParams();
  const today = useToday().slice(0, 7);
  return (m: string) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (m === today) n.delete('m');
        else n.set('m', m);
        return n;
      },
      { replace: true },
    );
}

/** T42. The hero is the number — available this month — never a chart. */
export function CategoryDetail() {
  const { categoryId = '' } = useParams();
  const [params] = useSearchParams();
  const today = useToday();
  const month = params.get('m') ?? today.slice(0, 7);
  // Opened from somewhere other than the Budget (the Dashboard), the back control says so.
  const back = backFrom(params.get('from'), {
    label: 'Budget',
    to: month === today.slice(0, 7) ? '/budget' : `/budget?m=${month}`,
  });
  const onMonth = useMonthPicker();
  return <CategoryDetailBody categoryId={categoryId} month={month} back={back} onMonth={onMonth} />;
}

/**
 * The category detail content, shared by the mobile full-page push (`CategoryDetail`
 * above) and the desktop master/detail panel (`CategoryDetailPanel` in Budget.tsx) — same
 * five-zone template, same logic, just a different `back` target.
 */
function CategoryDetailBody({
  categoryId,
  month,
  back,
  onMonth,
}: {
  categoryId: string;
  month: string;
  back: { label: string; to: string };
  onMonth: (m: string) => void;
}) {
  const today = useToday();
  const period = usePeriod(month);
  const categories = useCategories();
  const history = useQuery({
    queryKey: ['category-history', categoryId, 13],
    queryFn: () => get<MonthSpend[]>(`/categories/${categoryId}/history?months=13`),
  });
  const txns = useTransactions({ category: categoryId, period: month });
  // The page lists the whole month, so keep pulling pages until there are none left.
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = txns;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const [forgiving, setForgiving] = useState(false);
  const [editingCat, setEditingCat] = useState(false);
  const [funding, setFunding] = useState<Withdrawal | null>(null);
  const invalidateMoney = useInvalidateMoney();
  const groups = useGroups();
  const navigate = useNavigate();
  const plan = usePlanFlow(month);

  const cat = categories.data?.find((c) => c.id === categoryId);
  // Savings withdrawals assigned to a category show here once tapped in, never on the Budget list.
  const isSavings = Boolean(cat?.isSavings);
  const assigned = useSavingsAssignments({
    period: month,
    ...(isSavings ? {} : { category: categoryId }),
  });
  const isIncome = groups.data?.find((g) => g.id === cat?.groupId)?.kind === 'income';
  const row = period.data?.categories.find((c) => c.categoryId === categoryId);
  if (!cat || !row || !period.data) {
    return (
      <DetailPage
        header={{ back, title: cat?.name ?? '' }}
        identity={{
          label: 'Available this month',
          hero: (
            <Loading compact>
              <Skeleton className="h-11 w-40" />
            </Loading>
          ),
        }}
      />
    );
  }
  const open = true;
  // Income is stored as negative spending (SPEC §1.1); show it as what came in.
  const earnedCents = isIncome ? -row.spentCents : row.spentCents;
  const tol = applyTolerance(row);
  const remainingCents = isIncome ? row.availableCents - earnedCents : tol.remainingCents;
  const list = txns.data?.pages.flatMap((p) => p.items) ?? [];
  const yearly = yearBars(
    history.data ?? [],
    month > today.slice(0, 7) ? month : today.slice(0, 7),
  );
  const bars = isIncome ? earnedBars(yearly) : yearly;
  const name = monthName(month, false);
  // Savings: what the month's transactions did to the savings category, split into money in
  // and money out. A withdrawal can be assigned to the category it paid for.
  const portionOf = (t: (typeof list)[number]) =>
    t.splits.filter((x) => x.categoryId === categoryId).reduce((n, x) => n + x.amountCents, 0);
  const depositsCents = list.reduce((n, t) => n + Math.max(0, portionOf(t)), 0);
  const withdrawnCents = list.reduce((n, t) => n + Math.max(0, -portionOf(t)), 0);
  const assignments = assigned.data ?? [];
  const assignmentOf = (txnId: string) => assignments.find((a) => a.txnId === txnId);
  const nameOf = (id: string) => categories.data?.find((c) => c.id === id)?.name ?? 'a category';
  const unassignedCents =
    withdrawnCents - assignments.filter((a) => !a.stale).reduce((n, a) => n + a.amountCents, 0);

  return (
    <>
      <DetailPage
        header={{
          back,
          title: `${cat.emoji ? `${cat.emoji} ` : ''}${cat.name}`,
          action: (
            <IconButton icon="pencil" label="Edit category" onClick={() => setEditingCat(true)} />
          ),
        }}
        shape={
          <MonthBars bars={bars} selected={month} loading={history.isPending} onPick={onMonth} />
        }
        factsTitle="Summary"
        facts={
          cat.isSavings ? (
            <>
              <ValueRow
                label="Monthly commitment"
                onClick={() => plan.open(cat, row, period.data?.poolCents ?? 0)}
              >
                <MoneyText cents={row.plannedCents} whole={row.plannedCents % 100 === 0} />
              </ValueRow>
              <ValueRow label={`Deposits in ${name}`}>
                <MoneyText cents={depositsCents} />
              </ValueRow>
              <ValueRow label={`Withdrawals in ${name}`}>
                <MoneyText cents={withdrawnCents} tone={withdrawnCents > 0 ? 'over' : 'ink'} />
              </ValueRow>
              <ValueRow label="Net moved">
                <MoneyText
                  cents={row.spentCents}
                  balance
                  tone={row.spentCents < 0 ? 'over' : 'ink'}
                />
              </ValueRow>
              {assignments.some((a) => !a.stale) && (
                <ValueRow label="Assigned to categories">
                  <MoneyText cents={withdrawnCents - unassignedCents} />
                </ValueRow>
              )}
              {withdrawnCents > 0 && (
                <ValueRow label="Not assigned">
                  <MoneyText cents={unassignedCents} />
                </ValueRow>
              )}
            </>
          ) : (
            <>
              <ValueRow label={isIncome ? `Left to earn in ${name}` : `Left in ${name}`}>
                <MoneyText
                  cents={remainingCents}
                  balance
                  tone={remainingCents < 0 && !isIncome ? 'over' : 'ink'}
                />
              </ValueRow>
              {(cat.rolloverPolicy === 'roll' || row.carriedInCents !== 0) && (
                <ValueRow label="Rolled over from last month">
                  <MoneyText
                    cents={row.carriedInCents}
                    balance
                    tone={row.carriedInCents < 0 ? 'over' : 'ink'}
                  />
                </ValueRow>
              )}
              <div className="border-b border-hairline py-3">
                {isIncome ? (
                  <FillBar filledCents={earnedCents} targetCents={row.availableCents} tick={null} />
                ) : (
                  <Rail
                    carriedInCents={row.carriedInCents}
                    plannedCents={row.plannedCents}
                    spentCents={tol.spentCents}
                    availableCents={row.availableCents}
                    tick={null}
                  />
                )}
              </div>
              <ValueRow
                label="Planned"
                {...(open
                  ? { onClick: () => plan.open(cat, row, period.data?.poolCents ?? 0) }
                  : {})}
              >
                <MoneyText cents={row.plannedCents} whole={row.plannedCents % 100 === 0} />
              </ValueRow>
              <ValueRow label={isIncome ? 'Earned' : 'Total amount'}>
                <MoneyText cents={earnedCents} />
              </ValueRow>
              {list.length > 0 && !txns.hasNextPage && (
                <ValueRow label="Average transaction">
                  <MoneyText cents={Math.round(earnedCents / list.length)} />
                </ValueRow>
              )}
              {month === today.slice(0, 7) && row.carriedInCents < 0 && (
                <div className="py-3">
                  <Button
                    variant="quiet"
                    className="w-full bg-sage-100"
                    onClick={() => setForgiving(true)}
                  >
                    Reset rollover
                  </Button>
                </div>
              )}
            </>
          )
        }
        related={[
          {
            title: 'Transactions',
            children: (
              <>
                {list.length === 0 && (
                  <p className="py-3 text-ink-muted">Nothing filed here yet.</p>
                )}
                {list.map((t) => {
                  const out = cat.isSavings ? Math.max(0, -portionOf(t)) : 0;
                  const a = assignmentOf(t.id);
                  return (
                    <div key={t.id}>
                      <TxnRow
                        t={t}
                        periodId={month}
                        categoryId={categoryId}
                        from={`${cat.name}|/budget/${categoryId}?m=${month}`}
                      />
                      {out > 0 && (
                        <div className="pb-2 pl-1 type-caption">
                          {a ? (
                            <span className="flex flex-wrap items-center gap-x-3">
                              <span className={a.stale ? 'text-clay' : 'text-gold-text'}>
                                {a.stale
                                  ? `No longer a withdrawal, still adds ${formatCents(a.amountCents)} to ${nameOf(a.categoryId)}`
                                  : `Funds ${nameOf(a.categoryId)} · ${formatCents(a.amountCents)}`}
                              </span>
                              {!a.stale && (
                                <button
                                  type="button"
                                  className="min-h-8 text-sage-700"
                                  onClick={() =>
                                    setFunding({
                                      txnId: t.id,
                                      amountCents: out,
                                      postedAt: t.postedAt,
                                    })
                                  }
                                >
                                  Change
                                </button>
                              )}
                              <button
                                type="button"
                                className="min-h-8 text-sage-700"
                                onClick={async () => {
                                  await removeAssignment(a.id);
                                  await invalidateMoney();
                                }}
                              >
                                Remove
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="min-h-8 rounded-button border border-sage-600 px-3 text-sage-700"
                              onClick={() =>
                                setFunding({ txnId: t.id, amountCents: out, postedAt: t.postedAt })
                              }
                            >
                              Fund a category
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            ),
          },
          // A category a savings withdrawal paid for says so here, never on the Budget list.
          ...(!cat.isSavings && assignments.length > 0
            ? [
                {
                  title: 'Funded by savings',
                  children: (
                    <>
                      {assignments.map((a) => (
                        <Link
                          key={a.id}
                          to={`/transactions/${a.txnId}?from=${encodeURIComponent(`${cat.name}|/budget/${categoryId}?m=${month}`)}`}
                          className="flex min-h-11 items-center justify-between gap-3 border-b border-hairline py-2 last:border-b-0 active:bg-sage-100"
                        >
                          <span className="min-w-0">
                            Savings withdrawal
                            <span className="ml-1 text-ink-muted">
                              {a.postedAt ? shortDate(a.postedAt) : ''}
                            </span>
                            {a.stale && (
                              <span className="block type-caption text-clay">
                                No longer a savings withdrawal. Remove it from the Savings page.
                              </span>
                            )}
                          </span>
                          <MoneyText cents={a.amountCents} />
                        </Link>
                      ))}
                    </>
                  ),
                },
              ]
            : []),
        ]}
      />
      {plan.sheets}
      <FundCategorySheet
        withdrawal={funding}
        existing={funding ? assignmentOf(funding.txnId) : undefined}
        onClose={() => setFunding(null)}
      />
      <CategoryEditSheet
        category={editingCat ? cat : null}
        groups={groups.data ?? []}
        onClose={() => setEditingCat(false)}
        onDeleted={() => navigate(back.to)}
      />
      <ForgiveSheet
        open={forgiving}
        onClose={() => setForgiving(false)}
        categoryId={categoryId}
        name={cat.name}
        amountCents={-row.carriedInCents}
        month={month}
      />
    </>
  );
}

/**
 * The desktop master/detail panel (H5): same five-zone content as the mobile push, just
 * placed beside the category list instead of replacing it. "Close" clears the panel by
 * dropping `?category=` rather than navigating away from `/budget`.
 */
export function CategoryDetailPanel({ categoryId, month }: { categoryId: string; month: string }) {
  const today = useToday();
  const back = {
    label: 'Close',
    to: month === today.slice(0, 7) ? '/budget' : `/budget?m=${month}`,
  };
  const onMonth = useMonthPicker();
  return <CategoryDetailBody categoryId={categoryId} month={month} back={back} onMonth={onMonth} />;
}

/** SPEC §2.8: the confirm names the amount and asks why. */
function ForgiveSheet({
  open,
  onClose,
  categoryId,
  name,
  amountCents,
  month,
}: {
  open: boolean;
  onClose: () => void;
  categoryId: string;
  name: string;
  amountCents: number;
  month: string;
}) {
  const invalidate = useInvalidateMoney();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet open={open} title="Forgive the deficit?" onClose={onClose}>
      <p className="text-ink-muted">
        {name} carried <MoneyText cents={-amountCents} tone="over" /> into {monthName(month, false)}
        . Forgiving it sets that to $0: the overspending stays in history, but stops reducing this
        month.
      </p>
      <label className="mt-4 flex flex-col gap-1">
        <span className="type-label text-ink-muted">Why</span>
        <input
          className="min-h-11 rounded-input border border-hairline bg-surface px-3"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Birthday dinner, one-off"
        />
      </label>
      {error && <p className="mt-2 text-clay">{error}</p>}
      <Button
        variant="danger"
        className="mt-6 w-full border border-clay"
        disabled={!reason.trim()}
        onClick={async () => {
          try {
            await api('POST', `/categories/${categoryId}/forgive`, { amountCents, reason });
            await invalidate();
            onClose();
          } catch (e) {
            setError(e instanceof ApiError ? e.message : 'Could not forgive.');
          }
        }}
      >
        Forgive {formatCents(amountCents)}
      </Button>
    </Sheet>
  );
}

/** Twelve months of spending, the one on screen picked out. */
function MonthBars({
  bars,
  selected,
  loading,
  onPick,
}: {
  bars: MonthSpend[];
  selected: string;
  loading: boolean;
  onPick: (m: string) => void;
}) {
  const max = Math.max(1, ...bars.map((b) => b.spentCents));
  const H = 120;
  return (
    <figure className="m-0" aria-label="Spending by month">
      <div className="flex items-end gap-1.5" style={{ height: H }}>
        {bars.map((b) => {
          const h = loading ? 6 : Math.max(Math.round((Math.max(b.spentCents, 0) / max) * H), 4);
          return (
            <button
              type="button"
              key={b.periodId}
              aria-label={`${monthName(b.periodId, false)}: ${formatCents(b.spentCents)}`}
              aria-pressed={b.periodId === selected}
              disabled={loading}
              onClick={() => onPick(b.periodId)}
              className="flex h-full min-w-0 flex-1 items-end"
            >
              <div
                title={`${monthName(b.periodId, false)}: ${formatCents(b.spentCents)}`}
                className={`w-full rounded-t-[5px] rounded-b-[2px] ${
                  loading
                    ? 'animate-pulse bg-hairline'
                    : b.periodId === selected
                      ? 'bg-sage-600'
                      : 'bg-sage-300'
                }`}
                style={{ height: h }}
              />
            </button>
          );
        })}
      </div>
      <div aria-hidden className="mt-1.5 flex gap-1.5">
        {bars.map((b) => (
          <span
            key={b.periodId}
            className={`min-w-0 flex-1 text-center text-[10px] tracking-wide uppercase ${
              b.periodId === selected ? 'font-semibold text-ink' : 'text-ink-faint'
            }`}
          >
            {monthName(b.periodId, false).slice(0, 3)}
          </span>
        ))}
      </div>
    </figure>
  );
}
