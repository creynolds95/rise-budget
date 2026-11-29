import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import type { PeriodResponse } from '../lib/types';
import { SCROLLER_ID } from '../lib/scroller';
import { transitionClick } from '../lib/transition';
import { surplusTone } from '../lib/surplus';
import { SummaryCard } from '../routes/Budget';
import { AccountsPicker } from './AccountsPicker';
import {
  DebtPanel,
  GoalsPanel,
  MortgagePanel,
  RetirementPanel,
  useDashboardAccounts,
} from './DashboardTiles';
import { SpendingPanel } from './SpendingSection';
import { MoneyText } from './primitives/MoneyText';
import { Skeleton } from './primitives/Skeleton';

const OVER_CAP = 3;
const ACCOUNTS_CAP = 3;
/** With nothing over budget the freed room goes to Accounts. */
const ACCOUNTS_CAP_ROOMY = 5;
/** Below this window height the health panel hides and page 1 is just the month. */
const PANEL_MIN_HEIGHT = 700;

export type PanelId = 'spending' | 'goals' | 'mortgage' | 'retirement' | 'debt';
const PANELS: { id: PanelId; label: string }[] = [
  { id: 'spending', label: 'Spending' },
  { id: 'goals', label: 'Goals' },
  { id: 'mortgage', label: 'Mortgage' },
  { id: 'retirement', label: 'Retire' },
  { id: 'debt', label: 'Debt' },
];
/** Most tabs shown at once. */
const TAB_CAP = 4;
/** The panel is this share of the scrolling area's height (about 0.75 of the 3.10 size). */
const PANEL_FRAC = 0.27;
const PANEL_MIN = 150;
/** One Accounts row, with its divider. */
const ACCOUNT_ROW = 33;
/** Where tapping a tab's content goes: the full version of what the panel summarises. */
const PANEL_TO: Record<PanelId, string> = {
  spending: '/budget',
  goals: '/financial-health/savings',
  mortgage: '/financial-health/mortgage',
  retirement: '/financial-health/retirement',
  debt: '/financial-health/debt',
};
const TAB_KEY = 'rise.dashboard.healthTab';

/** The height of the scrolling area, so the pages can be exactly one screen tall. */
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
const title = 'type-label text-ink-muted';

/** A small title above its tile. */
function Block({
  name,
  action,
  children,
  className = '',
}: {
  name: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`flex flex-col gap-0.5 ${className}`}>
      <div className="flex min-h-5 items-center justify-between">
        <h2 className={title}>{name}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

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
    <Block name="Surplus">
      <Link
        to="/cash-to-payday"
        onClick={transitionClick(navigate, '/cash-to-payday')}
        className={`${card} block px-4 py-2 active:bg-sage-100`}
      >
        {!loaded ? (
          <Skeleton className="h-9 w-32" />
        ) : noSchedule ? (
          <span className="type-body text-ink-muted">Confirm your pay dates</span>
        ) : (
          <MoneyText cents={cents} tone={surplusTone(cents)} className="money-lg" whole />
        )}
      </Link>
    </Block>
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
  cap,
}: {
  items: { categoryId: string; remainingCents: number }[];
  names: Map<string, { name: string; emoji?: string | null }>;
  month: string;
  cap: number;
}) {
  const navigate = useNavigate();
  const shown = items.slice(0, cap);
  const rest = items.length - shown.length;
  return (
    <Block name="Over budget">
      <div className={`${card} border-l-4 border-clay px-4 py-1`}>
        {shown.map((i) => {
          const to = `/budget/${i.categoryId}?m=${month}`;
          const c = names.get(i.categoryId);
          return (
            <Link
              key={i.categoryId}
              to={to}
              onClick={transitionClick(navigate, to)}
              className="flex min-h-8 items-center justify-between gap-3 border-b border-hairline last:border-b-0 active:bg-sage-100"
            >
              <span className="min-w-0 truncate">
                {c?.emoji ? `${c.emoji} ` : ''}
                {c?.name ?? 'Category'}
              </span>
              <MoneyText cents={i.remainingCents} tone="over" whole className="font-semibold" />
            </Link>
          );
        })}
        {rest > 0 && (
          <Link
            to="/budget"
            onClick={transitionClick(navigate, '/budget')}
            className="flex min-h-6 items-center justify-center type-caption text-ink-muted active:text-ink"
          >
            +{rest} more
          </Link>
        )}
      </div>
    </Block>
  );
}

export type TopId = 'surplus' | 'review' | 'budget' | 'over' | 'accounts';

function Accounts({ cap }: { cap: number }) {
  const { ready, picked, shown } = useDashboardAccounts();
  const [picking, setPicking] = useState(false);
  const list = shown.slice(0, cap);
  return (
    <Block
      name="Accounts"
      action={
        <button
          type="button"
          onClick={() => setPicking(true)}
          className="-mr-2 min-h-6 px-2 type-label text-ink-muted active:text-ink"
        >
          Edit
        </button>
      }
    >
      <div className={`${card} px-4 py-0.5`}>
        {!ready ? (
          <Skeleton className="my-1 h-16 w-full" />
        ) : shown.length === 0 ? (
          <p className="py-1 text-ink-muted">No accounts</p>
        ) : (
          list.map((a) => (
            <Link
              key={a.id}
              to={`/accounts/${a.id}`}
              className="flex min-h-8 items-center justify-between gap-3 border-b border-hairline last:border-b-0 active:bg-sage-100"
            >
              <span className="min-w-0 truncate">{a.name}</span>
              <MoneyText
                cents={a.balanceCents}
                whole
                tone={a.balanceCents > 0 ? 'in' : a.balanceCents < 0 ? 'over' : 'ink'}
                className="shrink-0"
              />
            </Link>
          ))
        )}
      </div>
      <AccountsPicker open={picking} onClose={() => setPicking(false)} selectedIds={picked} />
    </Block>
  );
}

function useTallEnough(): boolean {
  const [tall, setTall] = useState(() => window.innerHeight >= PANEL_MIN_HEIGHT);
  useEffect(() => {
    const mq = window.matchMedia(`(min-height: ${PANEL_MIN_HEIGHT}px)`);
    const on = () => setTall(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return tall;
}

function savedTab(panels: PanelId[]): PanelId {
  try {
    const v = localStorage.getItem(TAB_KEY);
    if (v && panels.includes(v as PanelId)) return v as PanelId;
  } catch {
    /* private mode: the first tab is fine */
  }
  return panels[0] as PanelId;
}

/**
 * The compact health panel under Accounts: Spending / Goals / Mortgage / Retire, each a headline
 * and a small chart. Tapping the content opens that tab's full page.
 */
function HealthPanel(props: {
  height: number;
  panels: PanelId[];
  month: string;
  spentCents: number;
  elapsedDays: number;
}) {
  const navigate = useNavigate();
  const tabs = props.panels.slice(0, TAB_CAP).flatMap((id) => PANELS.filter((x) => x.id === id));
  const [picked, setPicked] = useState<PanelId>(() => savedTab(props.panels.slice(0, TAB_CAP)));
  const active = tabs.some((t) => t.id === picked) ? picked : (tabs[0]?.id as PanelId);
  const to = PANEL_TO[active];
  const pick = (id: PanelId) => {
    setPicked(id);
    try {
      localStorage.setItem(TAB_KEY, id);
    } catch {
      /* not remembered, still works */
    }
  };
  return (
    <div className="flex flex-none flex-col" style={{ height: props.height }}>
      <section className="flex min-h-0 flex-1 flex-col gap-1">
        <div role="tablist" aria-label="Financial health" className="flex gap-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={t.id === active}
              onClick={() => pick(t.id)}
              className={`relative inline-flex h-7 min-w-0 flex-1 items-center justify-center rounded-full px-1.5 text-[12px] leading-4 font-medium before:absolute before:-inset-x-0.5 before:-inset-y-2 before:content-[''] ${t.id === active ? 'bg-sage-700 text-surface' : 'bg-sage-100 text-ink-muted active:text-ink'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className={`${card} flex min-h-0 flex-1 flex-col overflow-hidden px-3 py-2`}>
          <Link
            to={to}
            onClick={transitionClick(navigate, to)}
            className="flex min-h-0 flex-1 flex-col"
          >
            {active === 'spending' && (
              <SpendingPanel
                month={props.month}
                spentCents={props.spentCents}
                elapsedDays={props.elapsedDays}
              />
            )}
            {active === 'goals' && <GoalsPanel />}
            {active === 'mortgage' && <MortgagePanel />}
            {active === 'retirement' && <RetirementPanel />}
            {active === 'debt' && <DebtPanel />}
          </Link>
        </div>
      </section>
    </div>
  );
}

/**
 * The phone Dashboard: one screen, no paging. Surplus, the review call to action, Budget, Over
 * budget (only when something is over), Accounts, and below them the health panel (hidden on a
 * very short window). A short phone scrolls.
 */
export function OneScreenDashboard(props: {
  /** The full-width blocks to show, top to bottom (Customize); `panels` are the panel's tabs in order. */
  blocks: TopId[];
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
  const tall = useTallEnough();
  const { blocks, period: p } = props;
  const showOver = blocks.includes('over') && props.over.length > 0;
  const hasPanel = tall && props.panels.length > 0;
  // With no panel under them the blocks take its room.
  const cap = (n: number, extra: number) => (hasPanel ? n : n + extra);
  const hasNotes = props.notes != null && props.notes !== false;
  const panelHeight = Math.max(PANEL_MIN, Math.round((height ?? 0) * PANEL_FRAC));
  // The room the smaller panel frees goes to more Accounts rows, one at a time, while a whole
  // row fits in the gap under the panel; an overflowing page takes one back.
  const { shown } = useDashboardAccounts();
  const baseRows = showOver ? ACCOUNTS_CAP : ACCOUNTS_CAP_ROOMY;
  const [more, setMore] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const gap = useRef<HTMLDivElement>(null);
  const room = Math.max(0, shown.length - baseRows);
  useLayoutEffect(() => {
    const g = gap.current;
    const box = scroller.current;
    if (!hasPanel || !g || !box || height == null) return;
    const fit = () => {
      if (box.scrollHeight > box.clientHeight + 1) setMore((m) => Math.max(0, m - 1));
      else if (g.clientHeight >= ACCOUNT_ROW) setMore((m) => Math.min(room, m + 1));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    ro.observe(g);
    return () => ro.disconnect();
  }, [hasPanel, height, more, room, showOver, props.over.length, props.notes]);
  const rows = hasPanel ? baseRows + Math.min(more, room) : baseRows + 3;
  return (
    <div className="flex flex-col" style={height ? { height } : undefined}>
      <div ref={scroller} className="h-full w-full overflow-y-auto">
        <div className="gutter mx-auto flex min-h-full max-w-2xl flex-col gap-1.5 pt-1.5 pb-1.5">
          {hasNotes && props.notes}
          {blocks.map((id) => {
            switch (id) {
              case 'surplus':
                return (
                  <Surplus
                    key={id}
                    cents={props.surplus.cents}
                    loaded={props.surplus.loaded}
                    noSchedule={props.surplus.noSchedule}
                  />
                );
              case 'review':
                if (props.reviewCount === 0 && props.surplusReviewCount === 0) return null;
                return (
                  <ReviewBar
                    key={id}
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
                );
              case 'budget':
                return (
                  <Block key={id} name="Budget">
                    <SummaryCard
                      compact
                      p={p}
                      expenseCarriedCents={props.expenseCarriedCents}
                      to="/budget"
                    />
                  </Block>
                );
              case 'over':
                return showOver ? (
                  <Over
                    key={id}
                    items={props.over}
                    names={props.names}
                    month={props.month}
                    cap={cap(OVER_CAP, 2)}
                  />
                ) : null;
              case 'accounts':
                return <Accounts key={id} cap={rows} />;
            }
          })}
          {hasPanel && (
            <HealthPanel
              height={panelHeight}
              panels={props.panels}
              month={props.month}
              spentCents={p.totals.spentCents}
              elapsedDays={p.pace.elapsedDays}
            />
          )}
          {hasPanel && <div ref={gap} className="min-h-0 flex-1" />}
        </div>
      </div>
    </div>
  );
}
