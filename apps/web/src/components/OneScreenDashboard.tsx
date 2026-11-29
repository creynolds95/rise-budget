import { useEffect, useRef, useState, type ReactNode } from 'react';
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
const ACCOUNTS_CAP = 4;
/** With nothing over budget the freed room goes to Accounts. */
const ACCOUNTS_CAP_ROOMY = 6;

export type PanelId = 'spending' | 'goals' | 'mortgage' | 'retirement';
const PANELS: { id: PanelId; label: string }[] = [
  { id: 'spending', label: 'Spending' },
  { id: 'goals', label: 'Goals' },
  { id: 'mortgage', label: 'Mortgage' },
  { id: 'retirement', label: 'Retirement' },
];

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
}: {
  items: { categoryId: string; remainingCents: number }[];
  names: Map<string, { name: string; emoji?: string | null }>;
  month: string;
}) {
  const navigate = useNavigate();
  const shown = items.slice(0, OVER_CAP);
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

function Accounts({ cap }: { cap: number }) {
  const navigate = useNavigate();
  const { ready, picked, shown } = useDashboardAccounts();
  const [picking, setPicking] = useState(false);
  const list = shown.slice(0, cap);
  return (
    <Block
      name="Accounts"
      action={
        <span className="-mr-2 flex items-center">
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="min-h-6 px-2 type-label text-ink-muted active:text-ink"
          >
            Edit
          </button>
          <Link
            to="/accounts"
            onClick={transitionClick(navigate, '/accounts')}
            className="min-h-6 px-2 type-label text-ink-muted active:text-ink"
          >
            See all ›
          </Link>
        </span>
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

/** Page 2: Spending, Goals, Mortgage and Retirement, each filling an equal share of the screen. */
function HealthPage(props: {
  panels: PanelId[];
  month: string;
  spentCents: number;
  elapsedDays: number;
}) {
  return (
    <div className="gutter mx-auto flex h-full max-w-2xl flex-col gap-1.5 pt-1.5 pb-1.5">
      {PANELS.filter((x) => props.panels.includes(x.id)).map((x) => (
        <Block
          key={x.id}
          name={x.label}
          className={x.id === 'goals' ? 'flex-none' : 'min-h-40 flex-1'}
        >
          <div className={`${card} flex min-h-0 flex-1 flex-col overflow-hidden p-3`}>
            {x.id === 'spending' && (
              <SpendingPanel
                month={props.month}
                spentCents={props.spentCents}
                elapsedDays={props.elapsedDays}
              />
            )}
            {x.id === 'goals' && <GoalsPanel />}
            {x.id === 'mortgage' && <MortgagePanel />}
            {x.id === 'retirement' && <RetirementPanel />}
          </div>
        </Block>
      ))}
    </div>
  );
}

function Dots({ page, count, go }: { page: number; count: number; go: (i: number) => void }) {
  if (count < 2) return null;
  return (
    <div
      className="flex justify-center gap-2 pt-1 pb-1.5"
      role="tablist"
      aria-label="Dashboard page"
    >
      {Array.from({ length: count }, (_, i) => (
        <button
          key={i}
          type="button"
          role="tab"
          aria-selected={i === page}
          aria-label={`Page ${i + 1}`}
          onClick={() => go(i)}
          className="flex size-4 items-center justify-center"
        >
          <span className={`size-1.5 rounded-full ${i === page ? 'bg-sage-700' : 'bg-hairline'}`} />
        </button>
      ))}
    </div>
  );
}

/**
 * The phone Dashboard, two swipeable pages. Page 1 fits one screen with no scroll: Surplus, the
 * review call to action, Budget, Over budget (only when something is over) and Accounts. Page 2
 * holds Spending, Goals, Mortgage and Retirement. A very short phone scrolls within a page.
 */
export function OneScreenDashboard(props: {
  /** Which fixed blocks to show (Customize); the panels list what page 2 holds. */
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
  const pager = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const showOver = show.over && props.over.length > 0;
  const pages = props.panels.length > 0 ? 2 : 1;
  const go = (i: number) => {
    const el = pager.current;
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' });
  };
  const hasNotes = props.notes != null && props.notes !== false;
  return (
    <div className="flex flex-col" style={height ? { height } : undefined}>
      <div
        ref={pager}
        onScroll={(e) => {
          const el = e.currentTarget;
          setPage(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
        }}
        className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className="h-full w-full shrink-0 snap-start snap-always overflow-y-auto">
          <div className="gutter mx-auto flex min-h-full max-w-2xl flex-col gap-1.5 pt-1.5 pb-1.5">
            {hasNotes && props.notes}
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
              <Block name="Budget">
                <SummaryCard
                  compact
                  p={p}
                  expenseCarriedCents={props.expenseCarriedCents}
                  to="/budget"
                />
              </Block>
            )}
            {showOver && <Over items={props.over} names={props.names} month={props.month} />}
            {show.accounts && <Accounts cap={showOver ? ACCOUNTS_CAP : ACCOUNTS_CAP_ROOMY} />}
          </div>
        </div>
        {pages > 1 && (
          <div className="h-full w-full shrink-0 snap-start snap-always overflow-y-auto">
            <HealthPage
              panels={props.panels}
              month={props.month}
              spentCents={p.totals.spentCents}
              elapsedDays={p.pace.elapsedDays}
            />
          </div>
        )}
      </div>
      <Dots page={page} count={pages} go={go} />
    </div>
  );
}
