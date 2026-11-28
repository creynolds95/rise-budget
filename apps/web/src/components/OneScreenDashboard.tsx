import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import type { PeriodResponse } from '../lib/types';
import { SCROLLER_ID } from '../lib/scroller';
import { transitionClick } from '../lib/transition';
import { surplusTone } from '../lib/surplus';
import { SummaryCard } from '../routes/Budget';
import { AccountsPicker } from './AccountsPicker';
import { GoalsPanel, MortgagePanel, RetirementPanel, useDashboardAccounts } from './DashboardTiles';
import { SpendingPanel } from './SpendingSection';
import { MoneyText } from './primitives/MoneyText';
import { Skeleton } from './primitives/Skeleton';

const OVER_CAP = 3;
const ACCOUNTS_CAP = 5;
const PANEL_KEY = 'rise-dash-panel';

export type PanelId = 'spending' | 'goals' | 'mortgage' | 'retirement';
const PANELS: { id: PanelId; label: string }[] = [
  { id: 'spending', label: 'Spending' },
  { id: 'goals', label: 'Goals' },
  { id: 'mortgage', label: 'Mortgage' },
  { id: 'retirement', label: 'Retire' },
];

/** The height of the scrolling area, so the page can be exactly one screen tall. */
function useScrollerHeight(): number | undefined {
  const [h, setH] = useState<number>();
  useEffect(() => {
    const el = document.getElementById(SCROLLER_ID);
    if (!el) return;
    const read = () => setH(el.clientHeight);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return h;
}

const card = 'rounded-card bg-surface shadow-soft';
const label = 'type-label text-ink-muted';

function Surplus({
  cents,
  loaded,
  noSchedule,
}: {
  cents: number;
  loaded: boolean;
  noSchedule: boolean;
}) {
  const navigate = useNavigate();
  return (
    <Link
      to="/cash-to-payday"
      onClick={transitionClick(navigate, '/cash-to-payday')}
      className={`${card} block px-4 py-2 active:bg-sage-100`}
    >
      <span className="flex items-center justify-between gap-3">
        <span className={label}>Surplus</span>
        {!loaded ? (
          <Skeleton className="h-8 w-24" />
        ) : noSchedule ? (
          <span className="type-body text-ink-muted">Confirm your pay dates</span>
        ) : (
          <MoneyText cents={cents} tone={surplusTone(cents)} className="money-lg" whole />
        )}
      </span>
    </Link>
  );
}

/** The one gold call to action: slim, gone when there is nothing to review. */
function ReviewBar({ to, text }: { to: string; text: ReactNode }) {
  const navigate = useNavigate();
  return (
    <Link
      to={to}
      onClick={transitionClick(navigate, to)}
      className="flex min-h-10 items-center justify-between rounded-card border-l-4 border-gold bg-gold-100 px-4 shadow-soft active:brightness-95"
    >
      <span className="type-body font-semibold">{text}</span>
      <span className="type-label font-semibold text-gold-text">Review ›</span>
    </Link>
  );
}

function Over({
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
  const shown = all ? items : items.slice(0, OVER_CAP);
  return (
    <section className={`${card} border-l-4 border-clay px-4 py-1.5`}>
      <h2 className={label}>Over budget · {items.length}</h2>
      {shown.map((i) => {
        const to = `/budget/${i.categoryId}?m=${month}`;
        const c = names.get(i.categoryId);
        return (
          <Link
            key={i.categoryId}
            to={to}
            onClick={transitionClick(navigate, to)}
            className="flex min-h-6 items-center justify-between gap-3 active:bg-sage-100"
          >
            <span className="min-w-0 truncate">
              {c?.emoji ? `${c.emoji} ` : ''}
              {c?.name ?? 'Category'}
            </span>
            <MoneyText cents={i.remainingCents} tone="over" className="font-semibold" />
          </Link>
        );
      })}
      {items.length > OVER_CAP && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="flex min-h-6 w-full items-center justify-center type-caption text-ink-muted active:text-ink"
        >
          {all ? 'Show less' : `Show ${items.length - OVER_CAP} more`}
        </button>
      )}
    </section>
  );
}

function Accounts() {
  const { ready, picked, shown } = useDashboardAccounts();
  const [all, setAll] = useState(false);
  const [picking, setPicking] = useState(false);
  const list = all ? shown : shown.slice(0, ACCOUNTS_CAP);
  return (
    <section className={`${card} px-4 py-1.5`}>
      <div className="flex items-center justify-between">
        <h2 className={label}>Accounts</h2>
        <button
          type="button"
          onClick={() => setPicking(true)}
          className="-mr-2 min-h-6 px-2 type-caption text-ink-muted active:text-ink"
        >
          Edit
        </button>
      </div>
      {!ready ? (
        <Skeleton className="my-1 h-16 w-full" />
      ) : shown.length === 0 ? (
        <p className="text-ink-muted">No accounts</p>
      ) : (
        list.map((a) => (
          <Link
            key={a.id}
            to={`/accounts/${a.id}`}
            className="flex min-h-6 items-center justify-between gap-3 active:bg-sage-100"
          >
            <span className="min-w-0 truncate">{a.name}</span>
            <MoneyText
              cents={a.balanceCents}
              tone={a.balanceCents > 0 ? 'in' : a.balanceCents < 0 ? 'over' : 'ink'}
              className="shrink-0"
            />
          </Link>
        ))
      )}
      {shown.length > ACCOUNTS_CAP && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="flex min-h-6 w-full items-center justify-center type-caption text-ink-muted active:text-ink"
        >
          {all ? 'Show less' : `Show ${shown.length - ACCOUNTS_CAP} more`}
        </button>
      )}
      <AccountsPicker open={picking} onClose={() => setPicking(false)} selectedIds={picked} />
    </section>
  );
}

function readPanel(): PanelId | null {
  try {
    const v = localStorage.getItem(PANEL_KEY);
    return PANELS.some((p) => p.id === v) ? (v as PanelId) : null;
  } catch {
    return null;
  }
}

/** Spending, Goals, Mortgage and Retirement behind one switcher, filling the leftover height. */
function BottomPanel({
  panels,
  month,
  spentCents,
  elapsedDays,
}: {
  panels: PanelId[];
  month: string;
  spentCents: number;
  elapsedDays: number;
}) {
  const [picked, setPicked] = useState<PanelId | null>(readPanel);
  const current = picked && panels.includes(picked) ? picked : (panels[0] as PanelId);
  const pick = (id: PanelId) => {
    setPicked(id);
    try {
      localStorage.setItem(PANEL_KEY, id);
    } catch {
      /* storage blocked: the choice just lasts this visit */
    }
  };
  return (
    <section className={`${card} flex flex-1 flex-col p-3`}>
      <div role="tablist" aria-label="Dashboard panel" className="flex gap-1">
        {PANELS.filter((p) => panels.includes(p.id)).map((p) => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={p.id === current}
            onClick={() => pick(p.id)}
            className={`min-h-8 rounded-full px-3 type-caption ${
              p.id === current ? 'bg-sage-700 text-surface' : 'bg-canvas text-ink-muted'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="mt-2 flex min-h-0 flex-1 flex-col">
        {current === 'spending' && (
          <SpendingPanel month={month} spentCents={spentCents} elapsedDays={elapsedDays} />
        )}
        {current === 'goals' && <GoalsPanel />}
        {current === 'mortgage' && <MortgagePanel />}
        {current === 'retirement' && <RetirementPanel />}
      </div>
    </section>
  );
}

/**
 * The phone Dashboard: Surplus, the review call to action, Budget, Over budget, Accounts, and a
 * panel that takes whatever height is left, so the page fits one screen with no gap at the bottom.
 * A short phone scrolls instead (the panel keeps a minimum height).
 */
export function OneScreenDashboard(props: {
  /** Which fixed blocks to show (Customize); the panel shows the segments listed. */
  show: { surplus: boolean; review: boolean; budget: boolean; over: boolean; accounts: boolean };
  panels: PanelId[];
  notes: ReactNode;
  surplus: { cents: number; loaded: boolean; noSchedule: boolean };
  reviewCount: number;
  surplusReviewCount: number;
  period: PeriodResponse;
  expenseCarriedCents: number;
  over: { categoryId: string; remainingCents: number }[];
  names: Map<string, { name: string; emoji?: string | null }>;
  month: string;
}) {
  const height = useScrollerHeight();
  const { show, period: p } = props;
  return (
    <div
      className="gutter mx-auto flex max-w-2xl flex-col gap-1.5 pt-1.5 pb-1.5"
      style={height ? { minHeight: height } : undefined}
    >
      {props.notes}
      {show.surplus && (
        <Surplus
          cents={props.surplus.cents}
          loaded={props.surplus.loaded}
          noSchedule={props.surplus.noSchedule}
        />
      )}
      {show.review && (props.reviewCount > 0 || props.surplusReviewCount > 0) && (
        <ReviewBar
          to={props.reviewCount > 0 ? '/review' : '/cash-to-payday#review'}
          text={
            <>
              {props.reviewCount > 0 && (
                <>
                  <span className="money">{props.reviewCount}</span> new{' '}
                  {props.reviewCount === 1 ? 'transaction' : 'transactions'}
                </>
              )}
              {props.reviewCount > 0 && props.surplusReviewCount > 0 && ' · '}
              {props.surplusReviewCount > 0 && (
                <>
                  <span className="money">{props.surplusReviewCount}</span> in Surplus
                </>
              )}
            </>
          }
        />
      )}
      {show.budget && (
        <section>
          <SummaryCard compact p={p} expenseCarriedCents={props.expenseCarriedCents} to="/budget" />
        </section>
      )}
      {show.over && props.over.length > 0 && (
        <Over items={props.over} names={props.names} month={props.month} />
      )}
      {show.accounts && <Accounts />}
      {props.panels.length > 0 && (
        <BottomPanel
          panels={props.panels}
          month={props.month}
          spentCents={p.totals.spentCents}
          elapsedDays={p.pace.elapsedDays}
        />
      )}
    </div>
  );
}
