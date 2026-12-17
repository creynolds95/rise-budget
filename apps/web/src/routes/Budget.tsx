import { Loading } from '../components/Pending';
import { applyTolerance, type ViewCategory } from '@rise/shared/budget';
import type { Category, CategoryGroup, Reallocation } from '@rise/shared/schemas';
import { useQuery } from '@tanstack/react-query';
import { useState, type MouseEvent as ReactMouseEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { AddCategorySheet } from '../components/AddCategorySheet';
import { usePlanFlow } from '../components/PlanFlow';
import { Icon } from '../components/primitives/Icon';
import { Button } from '../components/primitives/Button';
import { FillBar } from '../components/primitives/FillBar';
import { MoneyText } from '../components/primitives/MoneyText';
import { Rail } from '../components/primitives/Rail';
import { Sheet } from '../components/primitives/Sheet';
import { Skeleton } from '../components/primitives/Skeleton';
import { CategoryDetailPanel } from './CategoryDetail';
import { ApiError, api, get } from '../lib/api';
import { addMonths, monthName, shortDate } from '../lib/dates';
import { useHeaderActions } from '../lib/headerActions';
import { useIsDesktop } from '../lib/media';
import { balanceIsZero, formatBalance, formatCents } from '../lib/money';
import { transitionClick } from '../lib/transition';

import { isLowRemaining } from '../lib/lowRemaining';
import { useCategories, useGroups, useInvalidateMoney, usePeriod, useToday } from '../lib/queries';
import type { PeriodResponse } from '../lib/types';

/** The Budget tab (T37): pool, groups with roll-ups, and a rail per category. */
export function Budget() {
  const today = useToday();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const month = params.get('m') ?? today.slice(0, 7);
  const period = usePeriod(month);
  const groups = useGroups();
  const categories = useCategories();
  const invalidate = useInvalidateMoney();
  const [adding, setAdding] = useState(false);
  const [pickingIncome, setPickingIncome] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const plan = usePlanFlow(month);
  const isDesktop = useIsDesktop();
  const selected = params.get('category');

  const settingsHref = `/settings/budget?from=${encodeURIComponent(`Budget|/budget${month === today.slice(0, 7) ? '' : `?m=${month}`}`)}`;
  useHeaderActions(
    <Link
      to={settingsHref}
      onClick={transitionClick(navigate, settingsHref)}
      aria-label="Budget settings"
      className="flex size-11 items-center justify-center rounded-full text-ink-muted active:bg-sage-100"
    >
      <Icon name="more" />
    </Link>,
  );

  if (!period.data || !groups.data || !categories.data)
    return (
      <Loading>
        <BudgetSkeleton />
      </Loading>
    );
  const p = period.data;
  const byId = new Map(categories.data.map((c) => [c.id, c]));
  const expenseGroups = groups.data.filter((g) => g.kind === 'expense');
  const incomeRows = p.categories.filter((c) => c.groupKind === 'income');
  const expenseCarriedCents = p.categories.reduce((n, c) => {
    const cat = byId.get(c.categoryId);
    return c.groupKind === 'expense' && cat?.budgeted && !c.isSavings ? n + c.carriedInCents : n;
  }, 0);

  // C8: unbudgeted categories (Transfer, Credit Card Payment, Other) have a real category row
  // for splits and rules, but never a budget line — showing one here would let the user "plan"
  // money for something that isn't spending. Budgeted ones with nothing planned, carried or
  // spent this month go to the collapsed Unbudgeted list instead of crowding the groups.
  const expenseRows = p.categories.filter((c) => {
    const cat = byId.get(c.categoryId);
    return c.groupKind === 'expense' && cat?.budgeted && !c.isSavings;
  });
  const savingsRows = p.categories.filter((c) => c.isSavings && byId.get(c.categoryId)?.budgeted);
  const idle = (c: ViewCategory) =>
    c.plannedCents === 0 && c.carriedInCents === 0 && c.spentCents === 0;
  const visibleRows = expenseRows.filter((c) => !idle(c));
  const unbudgetedRows = expenseRows.filter(idle);

  const openCategory = (categoryId: string) => {
    if (isDesktop) selectCategory(categoryId);
    else navigate(`/budget/${categoryId}?m=${month}`);
  };
  // One income category opens straight to its detail; several open a short picker.
  const openIncome = () => {
    const [only] = incomeRows;
    if (incomeRows.length === 1 && only) openCategory(only.categoryId);
    else if (incomeRows.length > 1) setPickingIncome(true);
  };

  const selectCategory = (categoryId: string) => {
    const next = new URLSearchParams(params);
    next.set('category', categoryId);
    setParams(next);
  };

  return (
    <div className={selected ? 'lg:flex lg:items-start lg:gap-10 lg:px-8' : ''}>
      <div
        className={`mx-auto max-w-2xl pb-16 ${selected ? 'hidden lg:block lg:mx-0 lg:max-w-[560px] lg:flex-shrink-0' : ''}`}
      >
        {/* Month and balance stay in view while the lists scroll. */}
        <div className="sticky max-lg:top-0 lg:top-[calc(var(--banner-h,0px)+var(--tabhead-h,0px))] z-[5] bg-canvas pb-1.5">
          <MonthSwitcher
            month={month}
            today={today}
            onChange={(m) => setParams(m === today.slice(0, 7) ? {} : { m })}
          />
          <LeftToBudget poolCents={p.poolCents} />
        </div>

        <div className="gutter -mr-2 mt-2 flex items-center justify-end">
          <Link
            to={settingsHref}
            onClick={transitionClick(navigate, settingsHref)}
            aria-label="Budget settings"
            className="hidden size-11 items-center justify-center rounded-full text-ink-muted active:bg-sage-100 lg:flex"
          >
            <Icon name="more" />
          </Link>
        </div>

        <section className="gutter mt-4">
          <h2 className="type-title">Summary</h2>
          <div className="mt-2">
            <SummaryCard
              p={p}
              expenseCarriedCents={expenseCarriedCents}
              accent
              {...(incomeRows.length > 0 ? { onOpenIncome: openIncome } : {})}
            />
          </div>
          {savingsRows.length > 0 && (
            <SavingsTile
              rows={savingsRows}
              withdrawnCents={p.savings.withdrawnCents}
              onOpen={(row) => {
                if (isDesktop) selectCategory(row.categoryId);
                else navigate(`/budget/${row.categoryId}?m=${month}`);
              }}
            />
          )}
        </section>

        {(error ?? plan.error) && <p className="gutter mt-4 text-clay">{error ?? plan.error}</p>}

        {/* Hairline between the Summary/Savings tiles (not budget lines) and the budget groups. */}
        <div className="gutter mt-6">
          <div className="h-px bg-gold/60" />
        </div>

        {/* Income lives in the Summary tile: tapping it opens the income category's detail
            page (planned, earned, rollover, transactions), so no group is repeated here. */}
        {incomeRows.length === 0 && (
          <p className="gutter mt-3 type-caption text-ink-muted">
            Paychecks count once they're filed under an income category.{' '}
            <button
              className="min-h-11 font-medium text-sage-700"
              onClick={async () => {
                setError(null);
                try {
                  const g = await api<{ id: string }>('POST', '/category-groups', {
                    name: 'Income',
                    kind: 'income',
                  });
                  await api('POST', '/categories', { groupId: g.id, name: 'Paycheck' });
                  await invalidate();
                } catch (e) {
                  setError(e instanceof ApiError ? e.message : 'Could not add it.');
                }
              }}
            >
              Add a Paycheck category
            </button>
          </p>
        )}
        {expenseGroups.length > 0 && (
          <div className="mt-6">
            <h2 className="gutter type-title">Expenses</h2>
            <div className="mt-1">
              <ColumnHeadings />
            </div>
          </div>
        )}
        {expenseGroups.length > 0 && month > today.slice(0, 7) && (
          <p className="gutter mb-1 type-caption text-ink-muted">
            Carry-over starts on the 1st. Until then this month shows its plan only.
          </p>
        )}

        <section className="mt-3">
          {expenseGroups.length === 0 ? (
            <EmptyBudget onAdd={() => setAdding(true)} />
          ) : (
            <>
              {expenseGroups.map((g) => {
                const rows = visibleRows.filter((c) => byId.get(c.categoryId)?.groupId === g.id);
                const idleRows = unbudgetedRows.filter(
                  (c) => byId.get(c.categoryId)?.groupId === g.id,
                );
                if (rows.length === 0 && idleRows.length === 0) return null;
                return (
                  <GroupSection
                    key={g.id}
                    group={g}
                    rows={rows}
                    idle={idleRows}
                    byId={byId}
                    month={month}
                    editable
                    onEdit={(row) => {
                      const category = byId.get(row.categoryId);
                      if (category) plan.open(category, row, p.poolCents);
                    }}
                    isDesktop={isDesktop}
                    onSelect={selectCategory}
                    kind="expense"
                  />
                );
              })}
            </>
          )}
        </section>

        {expenseGroups.length > 0 && (
          <div className="gutter mt-6">
            <Button variant="quiet" onClick={() => setAdding(true)}>
              + Add category
            </Button>
          </div>
        )}

        <Moves month={month} categories={categories.data} />

        {plan.sheets}
        <Sheet open={pickingIncome} title="Income" onClose={() => setPickingIncome(false)}>
          <ul>
            {incomeRows.map((r) => (
              <li key={r.categoryId} className="border-b border-hairline last:border-b-0">
                <button
                  type="button"
                  className="flex min-h-11 w-full items-center justify-between py-3 text-left"
                  onClick={() => {
                    setPickingIncome(false);
                    openCategory(r.categoryId);
                  }}
                >
                  <span>
                    {byId.get(r.categoryId)?.emoji ? `${byId.get(r.categoryId)?.emoji} ` : ''}
                    {byId.get(r.categoryId)?.name}
                  </span>
                  <span className="text-ink-muted">
                    <MoneyText cents={-r.spentCents} tone="muted" /> of{' '}
                    <MoneyText cents={r.plannedCents} tone="muted" />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
        <AddCategorySheet open={adding} groups={groups.data} onClose={() => setAdding(false)} />
      </div>
      {/* H5: desktop master/detail — the category detail panel sits beside the list instead
        of pushing over it. On mobile `selected` only ever comes from a desktop selection,
        so this stays hidden there; the mobile push still goes through /budget/:categoryId. */}
      {selected && (
        <div className="hidden border-t border-hairline pt-6 lg:block lg:flex-grow lg:border-t-0 lg:border-l lg:pt-2 lg:pl-10">
          <CategoryDetailPanel categoryId={selected} month={month} />
        </div>
      )}
    </div>
  );
}

/** The "Summary" tile: Income and Expenses at a glance. `to` makes the tile open that tab. */
export function SummaryCard({
  p,
  expenseCarriedCents,
  to,
  compact = false,
  accent = false,
  onOpenIncome,
}: {
  p: PeriodResponse;
  expenseCarriedCents: number;
  to?: string;
  /** One combined bar, for the phone Dashboard. */
  compact?: boolean;
  /** Gold side line: marks the Budget page's Summary as not a budget item. */
  accent?: boolean;
  /** Makes the Income row tappable: opens the income category's detail. */
  onOpenIncome?: () => void;
}) {
  const navigate = useNavigate();
  // The income categories are the plan (Paychecks is the source of truth); the period's own
  // stored expected-income figure is only the fallback when none are planned.
  const plannedIncome = p.categories
    .filter((c) => c.groupKind === 'income')
    .reduce((n, c) => n + c.plannedCents, 0);
  if (compact) {
    // One bar: the track is planned income, the fill is spending, a gold tick marks income
    // received so far, the dark tick is today. Spending past planned income turns it clay.
    const trackCents = plannedIncome || p.expectedIncomeCents;
    const toleranceCents = p.categories
      .filter((c) => c.groupKind === 'expense' && !c.isSavings)
      .reduce((n, c) => n + applyTolerance(c).spentCents - c.spentCents, 0);
    const spentCents = p.totals.spentCents;
    const over = trackCents - spentCents - toleranceCents < 0;
    return (
      <div
        {...(to ? { role: 'link', onClick: () => navigate(to, { replace: true }) } : {})}
        className={`rounded-card bg-surface px-4 py-[9px] shadow-soft ${to ? 'cursor-pointer active:bg-sage-100' : ''}`}
      >
        <div className="flex items-baseline justify-between gap-2">
          <span className="type-body">
            <MoneyText
              cents={spentCents}
              whole
              tone={over ? 'over' : 'ink'}
              className="font-semibold"
            />
            <span className="ml-1 text-ink-muted">spent</span>
          </span>
          <span className="type-caption">
            <MoneyText cents={p.actualIncomeCents} whole className="font-semibold" />
            <span className="text-ink-muted">
              {' '}
              of <MoneyText cents={trackCents} tone="muted" whole /> in
            </span>
          </span>
        </div>
        <div className="mt-2">
          <FillBar
            filledCents={spentCents + toleranceCents}
            targetCents={trackCents}
            tick={p.pace}
            over={over}
            markCents={p.actualIncomeCents}
          />
        </div>
      </div>
    );
  }
  return (
    <div
      {...(to ? { role: 'link', onClick: () => navigate(to, { replace: true }) } : {})}
      className={`rounded-card bg-surface py-1 shadow-soft ${accent ? 'border-l-4 border-gold pl-3 pr-4' : 'px-4'} ${to ? 'cursor-pointer active:bg-sage-100' : ''}`}
    >
      <SummaryRow
        label="Income"
        plannedCents={plannedIncome || p.expectedIncomeCents}
        filledCents={p.actualIncomeCents}
        doneLabel="earned"
        tick={p.pace}
        good
        {...(onOpenIncome ? { onOpen: onOpenIncome } : {})}
      />
      <SummaryRow
        label="Expenses"
        plannedCents={p.totals.plannedCents}
        filledCents={p.totals.spentCents}
        doneLabel="spent"
        tick={p.pace}
        carriedCents={expenseCarriedCents}
        toleranceCents={p.categories
          .filter((c) => c.groupKind === 'expense' && !c.isSavings)
          .reduce((n, c) => n + applyTolerance(c).spentCents - c.spentCents, 0)}
      />
    </div>
  );
}

/**
 * Savings, once (owner, 2026-12-01): the commitment is planned money, the movement is what
 * actually went in net of withdrawals. Never spending, never a row in the groups below.
 * Minus-spent is a net withdrawal, drawn in clay rather than red.
 */
function SavingsTile({
  rows,
  withdrawnCents,
  onOpen,
}: {
  rows: ViewCategory[];
  withdrawnCents: number;
  onOpen: (row: ViewCategory) => void;
}) {
  const planned = rows.reduce((n, r) => n + r.plannedCents, 0);
  const net = rows.reduce((n, r) => n + r.spentCents, 0);
  const drew = net < 0;
  const met = planned > 0 && net >= planned;
  const [first] = rows;
  return (
    <button
      type="button"
      disabled={rows.length !== 1 || !first}
      onClick={() => first && onOpen(first)}
      className="mt-3 block w-full rounded-card border-l-4 border-gold bg-surface py-3 pl-3 pr-4 text-left shadow-soft active:bg-sage-100"
    >
      <div className="flex items-baseline justify-between">
        <span className="font-medium">
          Savings
          {rows.length === 1 && <span className="ml-1 text-ink-muted">›</span>}
        </span>
        <span className="text-ink-muted">
          <MoneyText cents={planned} tone="muted" /> planned
        </span>
      </div>
      {planned > 0 && (
        <div className="mt-1.5">
          <FillBar filledCents={Math.max(0, net)} targetCents={planned} tick={null} over={false} />
        </div>
      )}
      <div className="mt-1.5 flex items-center justify-between type-caption">
        <span className="text-ink-muted">
          {drew ? (
            <>
              <span className="text-clay">Drew down </span>
              <MoneyText cents={Math.abs(net)} tone="over" className="font-semibold" />
            </>
          ) : (
            <>
              <MoneyText cents={net} tone="muted" /> set aside
            </>
          )}
        </span>
        {planned > 0 &&
          (met ? (
            <span className="font-semibold text-sage-700">Goal met</span>
          ) : (
            <span>
              <MoneyText cents={planned - net} tone="ink" className="font-semibold" />
              <span className="ml-1 text-ink-muted">remaining</span>
            </span>
          ))}
      </div>
      {withdrawnCents > 0 && (
        <p className="mt-1 type-caption text-ink-muted">
          Withdrew <MoneyText cents={withdrawnCents} whole tone="muted" />. It adds to Left to
          budget.
        </p>
      )}
    </button>
  );
}

function SummaryRow({
  label,
  plannedCents,
  filledCents,
  doneLabel,
  tick,
  good = false,
  carriedCents = 0,
  toleranceCents = 0,
  onOpen,
}: {
  label: string;
  plannedCents: number;
  filledCents: number;
  doneLabel: string;
  tick: PeriodResponse['pace'];
  /** Income: going past `plannedCents` is a good thing, never an overspend warning. */
  good?: boolean;
  carriedCents?: number;
  /** Rounding tolerance already applied per category: lifts the spend used for over/remaining. */
  toleranceCents?: number;
  /** Tapping the row opens its detail. */
  onOpen?: () => void;
}) {
  const remainingCents = plannedCents - filledCents - toleranceCents;
  const over = remainingCents < 0;
  const Wrap = onOpen ? 'button' : 'div';
  return (
    <Wrap
      {...(onOpen ? { type: 'button' as const, onClick: onOpen } : {})}
      className={`block w-full border-b border-hairline py-3 text-left last:border-b-0 ${onOpen ? 'active:bg-sage-100' : ''}`}
    >
      <div className="flex items-baseline justify-between">
        <span className="font-medium">
          {label}
          {onOpen && <span className="ml-1 text-ink-muted">›</span>}
        </span>
        <span className="text-ink-muted">
          <MoneyText cents={plannedCents} tone="muted" /> planned
        </span>
      </div>
      <div className="mt-1.5">
        <FillBar
          filledCents={filledCents + toleranceCents}
          targetCents={plannedCents}
          tick={tick}
          over={!good && over}
        />
      </div>
      <div className="mt-1.5 flex items-center justify-between type-caption">
        <span className="text-ink-muted">
          <MoneyText cents={filledCents} tone="muted" /> {doneLabel}
        </span>
        <span className="flex items-center gap-0.5">
          {carriedCents !== 0 && (
            <span className="text-sage-700">
              <Icon name="refresh" size={13} />
            </span>
          )}
          <MoneyText
            cents={good ? Math.abs(remainingCents) : remainingCents}
            tone={over ? (good ? 'in' : 'over') : 'ink'}
            className="font-semibold"
          />
          <span className="ml-1 text-ink-muted">{over && good ? 'over' : 'remaining'}</span>
        </span>
      </div>
    </Wrap>
  );
}

function MonthSwitcher({
  month,
  today,
  onChange,
}: {
  month: string;
  today: string;
  onChange: (m: string) => void;
}) {
  const current = today.slice(0, 7);
  // H6/A9: plan up to 12 months ahead of the current month.
  const furthest = addMonths(current, 12);
  return (
    <nav aria-label="Month" className="gutter pt-1">
      <div className="flex items-center justify-between rounded-card bg-surface p-1 shadow-soft ring-1 ring-hairline">
        <button
          className="hit-44 min-h-9 rounded-button bg-sage-100 px-3 text-sm text-sage-700 active:opacity-70"
          onClick={() => onChange(addMonths(month, -1))}
        >
          ‹ {monthName(addMonths(month, -1), false).slice(0, 3)}
        </button>
        <h1 className="font-serif text-lg">
          {monthName(month, month.slice(0, 4) !== current.slice(0, 4))}
        </h1>
        <button
          className="hit-44 min-h-9 rounded-button bg-sage-100 px-3 text-sm text-sage-700 active:opacity-70 disabled:opacity-30"
          disabled={month >= furthest}
          onClick={() => onChange(addMonths(month, 1))}
        >
          {monthName(addMonths(month, 1), false).slice(0, 3)} ›
        </button>
      </div>
    </nav>
  );
}

/** Column labels once for the whole list (Income and Expenses groups), over the fixed-width Planned/Remaining columns every row and group total line up under. */
function ColumnHeadings() {
  return (
    <div className="gutter mb-1 mr-4 flex items-center justify-end gap-3 type-caption text-ink-muted">
      <span className="w-[72px] border border-transparent px-2 text-right">Planned</span>
      <span className="w-[72px] border border-transparent px-2 text-right">Remaining</span>
    </div>
  );
}

function GroupSection({
  group,
  rows,
  idle = [],
  byId,
  month,
  editable,
  onEdit,
  isDesktop,
  onSelect,
  kind,
}: {
  group: CategoryGroup;
  rows: ViewCategory[];
  /** $0 categories: hidden behind "Show N unbudgeted" so the group stays short. */
  idle?: ViewCategory[];
  byId: Map<string, Category>;
  month: string;
  editable: boolean;
  onEdit: (row: ViewCategory) => void;
  isDesktop: boolean;
  onSelect: (categoryId: string) => void;
  kind: 'income' | 'expense';
}) {
  const [open, setOpen] = useState(true);
  const [showIdle, setShowIdle] = useState(false);
  const plannedTotal = rows.reduce((n, r) => n + r.plannedCents, 0);
  const remainingTotal = rows.reduce((n, r) => {
    const earned = kind === 'income' ? -r.spentCents : r.spentCents;
    return n + (kind === 'income' ? r.availableCents - earned : applyTolerance(r).remainingCents);
  }, 0);
  const groupOver = remainingTotal < 0;
  return (
    <section className="mt-8 first:mt-0">
      <button
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="gutter flex min-h-11 w-full items-center justify-between text-left"
      >
        <h3 className="type-label text-sm! font-extrabold text-ink">
          <span className="inline-flex items-center gap-1">
            <Disclosure open={open} />
            {group.name}
          </span>
        </h3>
        <span className="mr-4 flex items-center gap-3 text-sm font-semibold">
          <span className="flex w-[72px] items-center justify-end border border-transparent px-2">
            <MoneyText cents={plannedTotal} tone="ink" whole />
          </span>
          <span className="flex w-[72px] items-center justify-end border border-transparent px-2">
            <MoneyText
              cents={groupOver && kind === 'income' ? Math.abs(remainingTotal) : remainingTotal}
              tone={groupOver ? (kind === 'income' ? 'in' : 'over') : 'ink'}
              whole
            />
          </span>
        </span>
      </button>
      {open && (
        <div className="gutter">
          <ul className="overflow-hidden rounded-card bg-surface shadow-soft">
            {rows
              .sort(
                (a, b) =>
                  (byId.get(a.categoryId)?.sortOrder ?? 0) -
                  (byId.get(b.categoryId)?.sortOrder ?? 0),
              )
              .map((r) => (
                <BudgetRow
                  key={r.categoryId}
                  row={r}
                  category={byId.get(r.categoryId)}
                  month={month}
                  editable={editable}
                  onEdit={() => onEdit(r)}
                  isDesktop={isDesktop}
                  onSelect={onSelect}
                  kind={kind}
                />
              ))}
            {showIdle &&
              idle.map((r) => (
                <BudgetRow
                  key={r.categoryId}
                  row={r}
                  category={byId.get(r.categoryId)}
                  month={month}
                  editable={editable}
                  onEdit={() => onEdit(r)}
                  isDesktop={isDesktop}
                  onSelect={onSelect}
                  kind={kind}
                />
              ))}
          </ul>
          {idle.length > 0 && (
            <button
              onClick={() => setShowIdle(!showIdle)}
              aria-expanded={showIdle}
              className="mt-1 flex min-h-11 items-center gap-2 text-sm text-ink-muted"
            >
              <Icon name="eyeOff" size={16} />
              {showIdle ? 'Collapse' : 'Show'} {idle.length} unbudgeted
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function BudgetRow({
  row,
  category,
  month,
  editable,
  onEdit,
  isDesktop,
  onSelect,
  kind,
}: {
  row: ViewCategory;
  category: Category | undefined;
  month: string;
  editable: boolean;
  onEdit: () => void;
  isDesktop: boolean;
  onSelect: (categoryId: string) => void;
  kind: 'income' | 'expense';
}) {
  // For income, "spent" is money received, stored negative (SPEC §2.1's engine is spending-
  // shaped); earned/remaining-to-earn flip that back to what the row shows.
  const earnedCents = kind === 'income' ? -row.spentCents : row.spentCents;
  const tol = applyTolerance(row);
  const remainingCents = kind === 'income' ? row.availableCents - earnedCents : tol.remainingCents;
  // Earning more than planned is good, never an overspend warning (DESIGN-SYSTEM.md §1).
  const over = remainingCents < 0 && kind !== 'income';
  const navigate = useNavigate();
  const to = `/budget/${row.categoryId}?m=${month}`;
  const rolls = category?.rolloverPolicy === 'roll' && kind === 'expense';
  const open = (e: ReactMouseEvent) => {
    // H5: desktop opens the category beside the list instead of pushing over it.
    if (isDesktop) {
      e.preventDefault();
      onSelect(row.categoryId);
      return;
    }
    transitionClick(navigate, to)(e);
  };
  return (
    <li className="gutter border-b border-hairline last:border-b-0">
      <div className="flex items-center gap-2 pt-1.5">
        <Link
          to={to}
          onClick={open}
          className="flex min-h-10 min-w-0 flex-1 items-center gap-1.5 text-sm font-medium active:bg-sage-100"
        >
          {category?.emoji && (
            <span aria-hidden className="text-base leading-none">
              {category.emoji}
            </span>
          )}
          <span className="truncate">{category?.name ?? 'Category'}</span>
          {rolls && (
            <span
              role="img"
              aria-label="Leftover carries into next month"
              title="Leftover carries into next month"
              className="shrink-0 text-ink-faint"
            >
              <Icon name="refresh" size={14} />
            </span>
          )}
        </Link>
        {editable ? (
          <button
            onClick={onEdit}
            aria-label={`Planned for ${category?.name ?? 'category'}: ${formatCents(row.plannedCents)}. Change`}
            className="hit-44 flex min-h-9 w-[72px] shrink-0 items-center justify-end rounded-input border border-hairline px-2 text-sm font-semibold text-ink active:bg-sage-100"
          >
            <MoneyText cents={row.plannedCents} whole={row.plannedCents % 100 === 0} />
          </button>
        ) : (
          <span className="flex min-h-9 w-[72px] shrink-0 items-center justify-end rounded-input border border-hairline px-2 text-sm text-ink-muted">
            <MoneyText cents={row.plannedCents} tone="muted" whole={row.plannedCents % 100 === 0} />
          </span>
        )}
        <span
          aria-label={`${over ? 'Over' : 'Remaining'}: ${formatCents(Math.abs(remainingCents))}`}
          className={`flex min-h-9 w-[72px] shrink-0 items-center justify-end rounded-full px-2 text-sm font-semibold ${
            balanceIsZero(remainingCents)
              ? 'bg-hairline text-ink-muted'
              : over
                ? 'bg-clay-100 text-clay-text'
                : isLowRemaining(remainingCents, row.plannedCents)
                  ? 'bg-gold-100 text-gold-text'
                  : 'bg-sage-100 text-sage-700'
          }`}
        >
          <span className="money">
            {formatBalance(remainingCents, { sign: kind === 'income' ? 'never' : 'auto' })}
          </span>
        </span>
      </div>
      <Link to={to} onClick={open} tabIndex={-1} aria-hidden className="block pt-1 pb-3">
        {kind === 'income' ? (
          <FillBar filledCents={earnedCents} targetCents={row.availableCents} tick={null} />
        ) : (
          <Rail
            carriedInCents={row.carriedInCents}
            plannedCents={row.plannedCents}
            spentCents={tol.spentCents}
            availableCents={row.availableCents}
            tick={row.spendShape === 'linear' ? (row.pace?.tick ?? null) : null}
          />
        )}
      </Link>
    </li>
  );
}

/**
 * Income minus everything planned (plus last month's extra income): the pool. Positive means
 * money still to give a job, zero is a fully planned month, negative means planned past income.
 */
function LeftToBudget({ poolCents }: { poolCents: number }) {
  const over = poolCents < 0;
  return (
    <div
      className={`gutter mt-1.5 flex items-center justify-between rounded-card px-4 py-1.5 text-sm ${over ? 'bg-clay text-surface' : poolCents > 0 ? 'bg-sage-100' : 'bg-surface shadow-soft'}`}
      role="status"
    >
      <span className="font-medium">{over ? 'Over budget' : 'Left to budget'}</span>
      <MoneyText
        cents={poolCents}
        tone={over ? 'onClay' : poolCents > 0 ? 'in' : 'ink'}
        className="text-base font-semibold"
      />
    </div>
  );
}

/** The month's reallocation log (T38). */
function Moves({ month, categories }: { month: string; categories: Category[] }) {
  const [open, setOpen] = useState(false);
  const log = useQuery({
    queryKey: ['period', month, 'moves'],
    queryFn: () => get<Reallocation[]>(`/periods/${month}/reallocations`),
  });
  const moves = (log.data ?? []).filter((r) => r.fromCategoryId && r.toCategoryId);
  if (moves.length === 0) return null;
  const name = (id: string | null) => categories.find((c) => c.id === id)?.name ?? 'Pool';
  return (
    <section className="gutter mt-10">
      <button
        className="flex min-h-12 w-full items-center justify-between border-y border-hairline"
        onClick={() => setOpen(true)}
      >
        <span>Money moved this month</span>
        <span className="text-ink-muted">{moves.length} ›</span>
      </button>
      <Sheet open={open} title="Money moved" onClose={() => setOpen(false)}>
        <ul>
          {moves.map((m) => (
            <li key={m.id} className="border-b border-hairline py-3">
              <div className="flex justify-between">
                <span>
                  {name(m.fromCategoryId)} → {name(m.toCategoryId)}
                </span>
                <MoneyText cents={m.amountCents} />
              </div>
              <span className="type-caption text-ink-faint">
                {shortDate(m.createdAt.slice(0, 10))}
                {m.note ? ` · ${m.note}` : ''}
              </span>
            </li>
          ))}
        </ul>
      </Sheet>
    </section>
  );
}

function EmptyBudget({ onAdd }: { onAdd: () => void }) {
  return (
    <section className="gutter mt-10">
      <div className="border-l-2 border-gold pl-4">
        <p className="type-title">Start with what you spend on.</p>
        <Button className="mt-4" onClick={onAdd}>
          Add your first category
        </Button>
      </div>
    </section>
  );
}

function BudgetSkeleton() {
  return (
    <div className="gutter mx-auto max-w-2xl pt-6">
      <Skeleton className="mx-auto h-7 w-40" />
      <Skeleton className="mt-6 h-4 w-28" />
      <Skeleton className="mt-2 h-11 w-48" />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="mt-8">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="mt-3 h-2 w-full" />
        </div>
      ))}
    </div>
  );
}

/** Open/closed marker for a collapsible section: one chevron, turned (C10). */
function Disclosure({ open }: { open: boolean }) {
  return (
    <span className={`inline-flex transition-transform ${open ? '' : '-rotate-90'}`}>
      <Icon name="chevronDown" size={16} />
    </span>
  );
}
