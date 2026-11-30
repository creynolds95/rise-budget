import { useHealthBack } from '../lib/nav';
import { Loading, PlanUnknown, useSettingsState } from '../components/Pending';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { monthlyInterest } from '@rise/shared/debt';
import type { DebtLoanPlan, DebtPlan } from '@rise/shared/schemas';
import { DetailPage } from '../components/detail/DetailPage';
import { Button } from '../components/primitives/Button';
import { WhatIfChart } from '../components/WhatIfChart';
import { Chart } from '../components/primitives/Chart';
import { MoneyField } from '../components/primitives/MoneyField';
import { MoneyText } from '../components/primitives/MoneyText';
import { EditRow, StaticRow } from '../components/primitives/Rows';
import { Menu } from '../components/primitives/Menu';
import { Sheet } from '../components/primitives/Sheet';
import { Skeleton } from '../components/primitives/Skeleton';
import { Toggle } from '../components/primitives/Toggle';
import { ApiError, api } from '../lib/api';
import {
  DEFAULT_DEBT_PLAN,
  aprFromText,
  chartPoints,
  aprToText,
  byName,
  startAppliedThrough,
  dueSuggestions,
  groupView,
  owedCents,
  payoffGap,
  planLoans,
  scenarioView,
  type GroupView,
  type Scenario,
} from '../lib/debt';
import { addMonths, monthName, periodOf } from '../lib/dates';
import { formatCents } from '../lib/money';
import { useAccounts, useInvalidateMoney, useMe, useToday } from '../lib/queries';

/** A short radio row, like the Investments range chips. */
function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-full bg-canvas p-1">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          onClick={() => onChange(o.id)}
          className={`min-h-9 rounded-full px-3 type-caption font-medium ${
            o.id === value ? 'bg-surface text-sage-700 shadow-soft' : 'text-ink-muted'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const targetValue = (t: Scenario['target']) => (typeof t === 'string' ? t : t.loanId);

/** Side-by-side what-ifs. Local only: Apply copies extra and strategy into the plan, nothing else. */
function WhatIf({
  loans,
  plan,
  period,
  onApply,
}: {
  loans: { plan: DebtLoanPlan; name: string; owedCents: number }[];
  plan: DebtPlan;
  period: string;
  onApply: (patch: Partial<DebtPlan>) => void;
}) {
  const blank = (): Scenario => ({
    extraCents: plan.extraCents,
    lumpCents: 0,
    lumpPeriod: period,
    target: plan.strategy,
    payOffIds: [],
  });
  const [list, setList] = useState<Scenario[]>(() => [blank()]);
  const opts = {
    extraCents: plan.extraCents,
    strategy: plan.strategy,
    rollForward: plan.rollForward,
  };
  const views = list.map((sc) => scenarioView(loans, opts, sc, period));
  const patch = (i: number, p: Partial<Scenario>) =>
    setList((l) => l.map((sc, j) => (j === i ? { ...sc, ...p } : sc)));
  const open = loans.filter((l) => l.owedCents > 0);
  return (
    <div>
      {list.length > 1 &&
        views.map((v, i) => (
          <StaticRow
            key={i}
            label={`Scenario ${i + 1}`}
            value={
              <span className="money">
                {v.debtFreePeriod ? monthName(v.debtFreePeriod) : '—'}
                {v.monthsSooner !== null && v.interestSavedCents !== null && (
                  <span className="block type-caption text-ink-muted">
                    {v.monthsSooner} mo sooner · saves{' '}
                    {formatCents(v.interestSavedCents, { whole: true })}
                  </span>
                )}
              </span>
            }
          />
        ))}
      {list.map((sc, i) => {
        const v = views[i];
        if (!v) return null;
        const label = (t: string) => `${t} (scenario ${i + 1})`;
        const changed =
          sc.extraCents !== plan.extraCents ||
          (typeof sc.target === 'string' && sc.target !== plan.strategy);
        return (
          <div key={i} className={list.length > 1 ? 'mt-4 border-t border-hairline pt-2' : ''}>
            <EditRow
              label="Extra per month"
              field={
                <MoneyField
                  label={label('Extra per month')}
                  cents={sc.extraCents}
                  onCommit={(c) => patch(i, { extraCents: c })}
                />
              }
            />
            <EditRow
              label="One-time payment"
              field={
                <MoneyField
                  label={label('One-time payment')}
                  cents={sc.lumpCents}
                  onCommit={(c) => patch(i, { lumpCents: c })}
                />
              }
            />
            {sc.lumpCents > 0 && (
              <>
                <EditRow
                  label="In"
                  field={
                    <input
                      aria-label={label('Month')}
                      type="month"
                      min={period}
                      value={sc.lumpPeriod}
                      onChange={(e) =>
                        /^\d{4}-\d{2}$/.test(e.target.value) &&
                        patch(i, { lumpPeriod: e.target.value < period ? period : e.target.value })
                      }
                      className="min-h-11 rounded-input border border-hairline bg-surface px-3 outline-none focus:border-sage-600"
                    />
                  }
                />
                <EditRow
                  label="Goes to"
                  field={
                    <select
                      aria-label={label('Goes to')}
                      value={targetValue(sc.target)}
                      onChange={(e) => {
                        const x = e.target.value;
                        patch(i, {
                          target: x === 'snowball' || x === 'avalanche' ? x : { loanId: x },
                        });
                      }}
                      className="min-h-11 max-w-48 rounded-input border border-hairline bg-surface px-3 outline-none focus:border-sage-600"
                    >
                      <option value="snowball">Smallest</option>
                      <option value="avalanche">Highest rate</option>
                      {open.map((l) => (
                        <option key={l.plan.accountId} value={l.plan.accountId}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  }
                />
              </>
            )}
            <div className="py-3">
              <p className="mb-2 type-caption text-ink-muted">Pay off now</p>
              <div className="flex flex-wrap gap-2">
                {open.map((l) => {
                  const on = sc.payOffIds.includes(l.plan.accountId);
                  return (
                    <button
                      key={l.plan.accountId}
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      onClick={() =>
                        patch(i, {
                          payOffIds: on
                            ? sc.payOffIds.filter((id) => id !== l.plan.accountId)
                            : [...sc.payOffIds, l.plan.accountId],
                        })
                      }
                      className={`min-h-9 rounded-full border px-3 type-caption ${
                        on ? 'border-gold bg-gold/15 text-ink' : 'border-hairline text-ink-muted'
                      }`}
                    >
                      {l.name} · {formatCents(l.owedCents, { whole: true })}
                    </button>
                  );
                })}
              </div>
            </div>
            <WhatIfChart
              label="Total owed, current plan against this what-if"
              period={period}
              current={v.baseOwedByMonth}
              scenario={v.owedByMonth}
            />
            <StaticRow
              label="Debt-free"
              value={
                <span className="money">
                  {v.debtFreePeriod ? monthName(v.debtFreePeriod) : '—'}
                </span>
              }
            />
            {v.monthsSooner !== null && v.interestSavedCents !== null && (
              <>
                <StaticRow
                  label="Sooner by"
                  value={`${v.monthsSooner} ${v.monthsSooner === 1 ? 'month' : 'months'}`}
                />
                <StaticRow
                  label="Interest saved"
                  value={<MoneyText cents={v.interestSavedCents} whole />}
                />
              </>
            )}
            {v.upfrontCents > 0 && (
              <StaticRow label="Paid up front" value={<MoneyText cents={v.upfrontCents} whole />} />
            )}
            {v.payoffs.map((p) => (
              <StaticRow
                key={p.name}
                label={p.name}
                value={
                  <span className="money">{p.payoffPeriod ? monthName(p.payoffPeriod) : '—'}</span>
                }
              />
            ))}
            <div className="flex gap-2 py-3">
              {changed && (
                <Button
                  onClick={() =>
                    onApply({
                      extraCents: sc.extraCents,
                      ...(typeof sc.target === 'string' ? { strategy: sc.target } : {}),
                    })
                  }
                >
                  Apply extra to plan
                </Button>
              )}
              {list.length > 1 && (
                <Button variant="quiet" onClick={() => setList((l) => l.filter((_, j) => j !== i))}>
                  Remove
                </Button>
              )}
            </div>
          </div>
        );
      })}
      <div className="py-3">
        <Button variant="quiet" onClick={() => setList((l) => [...l, blank()])}>
          Add a scenario
        </Button>
      </div>
    </div>
  );
}

/** Add a loan to the plan, or edit one. Nothing is saved until Save. */
function LoanSheet({
  open,
  onClose,
  loan,
  accountName,
  owed,
  candidates,
  today,
  onSave,
  onRemove,
}: {
  open: boolean;
  onClose: () => void;
  /** The loan being edited; null when adding. */
  loan: DebtLoanPlan | null;
  accountName: string | null;
  /** What the edited loan owes; adding reads it from the picked candidate. */
  owed: number;
  candidates: { id: string; name: string; owedCents: number }[];
  today: string;
  onSave: (l: DebtLoanPlan) => void;
  onRemove: (accountId: string) => void;
}) {
  const [accountId, setAccountId] = useState<string | null>(loan?.accountId ?? null);
  const [apr, setApr] = useState(loan ? aprToText(loan.aprMilliPct) : '');
  const [payment, setPayment] = useState(loan?.paymentCents ?? 0);
  const [dueDay, setDueDay] = useState(String(loan?.dueDay ?? 1));
  const [merchant, setMerchant] = useState(loan?.merchant ?? '');
  const period = periodOf(today);
  const [paidPick, setPaidPick] = useState<boolean | null>(null);
  const aprMilli = aprFromText(apr);
  const due = Number(dueDay);
  const name = merchant.trim();
  const owedNow = loan ? owed : (candidates.find((c) => c.id === accountId)?.owedCents ?? 0);
  const interest = aprMilli === null ? 0 : monthlyInterest(owedNow, aprMilli);
  const paid =
    paidPick ??
    (loan ? loan.appliedThrough >= period : startAppliedThrough(today, Number(dueDay)) >= period);
  const valid =
    accountId !== null &&
    aprMilli !== null &&
    Number.isInteger(due) &&
    due >= 1 &&
    due <= 31 &&
    (name === '' || name.length >= 3);
  return (
    <Sheet
      open={open}
      title={loan ? (accountName ?? 'Loan') : 'Add a loan'}
      onClose={onClose}
      action={{
        label: 'Save',
        disabled: !valid,
        onClick: () => {
          if (!valid || accountId === null || aprMilli === null) return;
          onSave({
            accountId,
            group: loan?.group ?? 'student',
            aprMilliPct: aprMilli,
            paymentCents: payment,
            escrowCents: loan?.escrowCents ?? 0,
            dueDay: due,
            merchant: name.toLowerCase(),
            appliedThrough: paid
              ? loan && loan.appliedThrough >= period
                ? loan.appliedThrough
                : period
              : ([loan?.appliedThrough ?? '9999-12', addMonths(period, -1)].sort()[0] as string),
          });
          onClose();
        },
      }}
    >
      {!loan && (
        <ul className="divide-y divide-hairline overflow-hidden rounded-card bg-surface shadow-soft">
          {candidates.length === 0 && (
            <li className="px-4 py-3 text-ink-muted">Every loan account is already in the plan.</li>
          )}
          {candidates.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                role="radio"
                aria-checked={accountId === c.id}
                onClick={() => setAccountId(c.id)}
                className="flex min-h-13 w-full items-center justify-between gap-3 px-4 py-3 text-left active:bg-sage-100"
              >
                <span className="min-w-0 truncate">{c.name}</span>
                <span className="flex items-center gap-3">
                  <MoneyText cents={c.owedCents} tone="muted" />
                  <span
                    aria-hidden
                    className={`size-5 rounded-full border ${
                      accountId === c.id ? 'border-sage-600 bg-sage-600' : 'border-hairline'
                    }`}
                  />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 overflow-hidden rounded-card bg-surface px-4 shadow-soft">
        <EditRow
          label="Rate"
          field={
            <span className="inline-flex min-h-11 items-center rounded-input border border-hairline bg-surface px-3 focus-within:border-sage-600">
              <input
                aria-label="Rate"
                inputMode="decimal"
                value={apr}
                onChange={(e) => setApr(e.target.value)}
                className="money w-16 bg-transparent text-right outline-none"
              />
              <span className="ml-1 text-ink-muted">%</span>
            </span>
          }
        />
        <EditRow
          label="Monthly payment"
          field={<MoneyField label="Monthly payment" cents={payment} draft onCommit={setPayment} />}
        />
        {interest > 0 && payment <= interest && (
          <p className="pb-3 type-caption text-clay money">
            Interest alone is {formatCents(interest)}/mo. Enter principal + interest, without
            escrow.
          </p>
        )}
        <EditRow
          label="Debit looks like"
          field={
            <input
              aria-label="Debit looks like"
              placeholder="e.g. mohela"
              autoCapitalize="none"
              value={merchant}
              onChange={(e) => setMerchant(e.target.value)}
              className="min-h-11 w-40 rounded-input border border-hairline bg-surface px-3 text-right outline-none focus:border-sage-600"
            />
          }
        />
        <EditRow
          label="Due day"
          field={
            <span className="inline-flex min-h-11 items-center rounded-input border border-hairline bg-surface px-3 focus-within:border-sage-600">
              <input
                aria-label="Due day"
                inputMode="numeric"
                value={dueDay}
                onChange={(e) => setDueDay(e.target.value)}
                className="money w-10 bg-transparent text-right outline-none"
              />
            </span>
          }
        />
        <EditRow
          label={`${monthName(period, false)} payment in balance`}
          field={
            <Toggle
              label={`${monthName(period, false)} payment in balance`}
              on={paid}
              onChange={setPaidPick}
            />
          }
        />
      </div>
      {loan && (
        <div className="mt-4">
          <Button
            variant="danger"
            onClick={() => {
              onRemove(loan.accountId);
              onClose();
            }}
          >
            Remove from plan
          </Button>
        </div>
      )}
    </Sheet>
  );
}

const payoffText = (r: GroupView['rows'][number]): string =>
  r.done
    ? 'Paid off'
    : r.payoffPeriod !== null
      ? monthName(r.payoffPeriod)
      : payoffGap(r) === 'no-payment'
        ? 'Set payment'
        : 'Never';

/** In place of a blank payoff date: what to fix. */
const gapNote = (r: GroupView['rows'][number]) =>
  payoffGap(r) === 'too-low' ? (
    <span className="block type-caption text-clay money">
      Doesn't cover {formatCents(r.interestCents)}/mo interest. Tap to enter principal + interest.
    </span>
  ) : null;

export function Debt() {
  const me = useMe().data;
  const settings = useSettingsState();
  const accounts = useAccounts().data;
  const today = useToday();
  const qc = useQueryClient();
  const invalidateMoney = useInvalidateMoney();
  // Sheets stay mounted so they slide out; a counter or the account id remounts them fresh.
  const [editing, setEditing] = useState<DebtLoanPlan | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addKey, setAddKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);
  const [settingsView, setSettingsView] = useState<'setup' | 'whatif'>('setup');

  const save = useMutation({
    mutationFn: (debt: DebtPlan) => api('PATCH', '/me/settings', { debt }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }),
  });

  const plan = me?.settings.debt ?? null;
  const period = periodOf(today);
  const live = useMemo(() => (accounts ?? []).filter((a) => !a.archivedAt), [accounts]);
  const student = useMemo(
    () =>
      plan
        ? groupView(
            planLoans(plan, live, 'student'),
            { extraCents: plan.extraCents, strategy: plan.strategy, rollForward: plan.rollForward },
            period,
          )
        : null,
    [plan, live, period],
  );
  const suggestions = plan ? dueSuggestions(plan, live, today) : [];

  const baseHeader = {
    back: useHealthBack(),
    title: 'Debt',
  };
  if (!me || !accounts) {
    return (
      <DetailPage
        header={baseHeader}
        shape={
          <Loading>
            <Skeleton className="h-64 w-full" />
          </Loading>
        }
      />
    );
  }

  const current = plan ?? DEFAULT_DEBT_PLAN;
  const edit = (patch: Partial<DebtPlan>) => save.mutate({ ...current, ...patch });
  const upsert = (l: DebtLoanPlan) =>
    edit({ loans: [...current.loans.filter((x) => x.accountId !== l.accountId), l] });
  const inPlan = new Set(current.loans.map((l) => l.accountId));
  const candidates = live
    .filter(
      (a) => !inPlan.has(a.id) && (a.kind === 'loan' || (a.kind === 'other' && a.balanceCents < 0)),
    )
    .map((a) => ({ id: a.id, name: a.name, owedCents: owedCents(a.balanceCents) }));
  const nameOf = (id: string) => accounts.find((a) => a.id === id)?.name ?? null;
  const openAdd = () => {
    setAddKey((k) => k + 1);
    setAdding(true);
  };
  const header = {
    ...baseHeader,
    action: (
      <Menu
        label="Debt options"
        items={[
          {
            label: 'Set up',
            icon: 'sliders',
            onSelect: () => {
              setSettingsView('setup');
              setManaging(true);
            },
          },
          {
            label: 'What if',
            icon: 'chart',
            onSelect: () => {
              setSettingsView('whatif');
              setManaging(true);
            },
          },
        ]}
      />
    ),
  };
  const openEdit = (l: DebtLoanPlan) => {
    setEditing(l);
    setEditOpen(true);
  };

  const apply = async () => {
    setError(null);
    try {
      for (const s of suggestions)
        await api('POST', `/accounts/${s.plan.accountId}/snapshots`, {
          asOf: today,
          balanceCents: -s.afterCents,
        });
      await skip();
      await invalidateMoney();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not update the balances.');
    }
  };
  const lastAuto =
    current.lastAuto &&
    !current.lastAuto.dismissed &&
    current.lastAuto.period >= addMonths(period, -1)
      ? current.lastAuto
      : null;
  const undoAuto = async () => {
    if (!lastAuto) return;
    setError(null);
    try {
      for (const l of lastAuto.loans)
        await api('POST', `/accounts/${l.accountId}/snapshots`, {
          asOf: l.asOf,
          balanceCents: -l.beforeCents,
        });
      // The month stays marked done, so the next sync doesn't apply it again.
      await api('PATCH', '/me/settings', { debt: { ...current, lastAuto: null } });
      await qc.invalidateQueries({ queryKey: ['me'] });
      await invalidateMoney();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not undo.');
    }
  };
  const dismissAuto = async () => {
    if (!current.lastAuto) return;
    setError(null);
    try {
      await api('PATCH', '/me/settings', {
        debt: { ...current, lastAuto: { ...current.lastAuto, dismissed: true } },
      });
      await qc.invalidateQueries({ queryKey: ['me'] });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not hide this.');
    }
  };
  const skip = async () => {
    const due = new Set(suggestions.map((s) => s.plan.accountId));
    await api('PATCH', '/me/settings', {
      debt: {
        ...current,
        loans: current.loans.map((l) =>
          due.has(l.accountId) ? { ...l, appliedThrough: period } : l,
        ),
      },
    });
    await qc.invalidateQueries({ queryKey: ['me'] });
  };

  const sheets = (
    <>
      <LoanSheet
        key={`add${addKey}`}
        open={adding}
        onClose={() => setAdding(false)}
        loan={null}
        accountName={null}
        owed={0}
        candidates={candidates}
        today={today}
        onSave={upsert}
        onRemove={() => {}}
      />
      <LoanSheet
        key={editing?.accountId ?? 'edit'}
        open={editOpen}
        onClose={() => setEditOpen(false)}
        loan={editing}
        accountName={editing ? nameOf(editing.accountId) : null}
        owed={owedCents(accounts.find((a) => a.id === editing?.accountId)?.balanceCents ?? 0)}
        candidates={[]}
        today={today}
        onSave={upsert}
        onRemove={(id) => edit({ loans: current.loans.filter((l) => l.accountId !== id) })}
      />
    </>
  );

  if ((!plan || plan.loans.length === 0) && settings !== 'current') {
    return <PlanUnknown header={baseHeader} label="Debt" state={settings} />;
  }
  if (!plan || plan.loans.length === 0 || !student) {
    return (
      <>
        <DetailPage
          header={header}
          identity={{ label: 'Debt', hero: <span className="text-ink-muted">Not set up</span> }}
          manage={
            <div className="py-3">
              <Button onClick={openAdd}>Add a loan</Button>
            </div>
          }
        />
        {sheets}
      </>
    );
  }

  const loanRow = (r: GroupView['rows'][number]) => (
    <button
      key={r.plan.accountId}
      type="button"
      onClick={() => openEdit(r.plan)}
      className="flex min-h-14 w-full items-center justify-between gap-3 border-b border-hairline py-3 text-left last:border-b-0 active:bg-sage-100"
    >
      <span className="min-w-0">
        <span className={`block truncate ${r.done ? 'text-ink-faint' : ''}`}>{r.name}</span>
        <span className="block type-caption text-ink-muted money">
          {r.done ? '' : <MoneyText cents={r.owedCents} tone="muted" whole />}
          {r.done ? '' : ' · '}
          {aprToText(r.plan.aprMilliPct)}% · {formatCents(r.plan.paymentCents)}/mo
        </span>
        {gapNote(r)}
      </span>
      <span className={`shrink-0 money ${r.done ? 'text-ink-faint' : ''}`}>{payoffText(r)}</span>
    </button>
  );
  const savings = (v: GroupView) =>
    v.monthsSooner !== null && v.interestSavedCents !== null ? (
      <>
        <StaticRow
          label="Sooner by"
          value={`${v.monthsSooner} ${v.monthsSooner === 1 ? 'month' : 'months'}`}
        />
        <StaticRow
          label="Interest saved"
          value={<MoneyText cents={v.interestSavedCents} whole />}
        />
      </>
    ) : null;

  const hasStudent = student.rows.length > 0;
  return (
    <>
      <DetailPage
        header={header}
        identity={
          hasStudent
            ? {
                label: 'Student loans debt-free',
                hero: student.debtFreePeriod ? (
                  <span className="money">{monthName(student.debtFreePeriod)}</span>
                ) : (
                  <span className="text-ink-muted">—</span>
                ),
                context: (
                  <span className="money">
                    {formatCents(student.owedCents, { whole: true })} owed
                    {student.debtFreePeriod
                      ? ` · ${formatCents(student.interestCents, { whole: true })} interest`
                      : ''}
                  </span>
                ),
              }
            : { label: 'Debt', hero: <span className="text-ink-muted">No student loans</span> }
        }
        shape={
          <>
            {lastAuto && (
              <div className="mb-4 rounded-card bg-surface p-4 shadow-soft">
                <p className="type-label font-semibold text-ink-muted">
                  {monthName(lastAuto.period, false)} payments applied
                </p>
                <ul className="mt-2">
                  {lastAuto.loans.map((l) => (
                    <li
                      key={l.accountId}
                      className="flex items-baseline justify-between gap-3 py-1.5"
                    >
                      <span className="min-w-0 truncate">{nameOf(l.accountId)}</span>
                      <span className="shrink-0 money text-ink-muted">
                        {formatCents(l.beforeCents, { whole: true })} →{' '}
                        <span className="text-ink">
                          {formatCents(l.afterCents, { whole: true })}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
                {lastAuto.debitCents > 0 && lastAuto.debitCents !== lastAuto.plannedCents && (
                  <p className="mt-2 type-caption text-ink-muted money">
                    The debit was {formatCents(lastAuto.debitCents)}; your plan says{' '}
                    {formatCents(lastAuto.plannedCents)}.
                  </p>
                )}
                {!suggestions.length && error && <p className="mt-2 text-clay">{error}</p>}
                <div className="mt-3 flex gap-2">
                  <Button variant="quiet" onClick={() => void dismissAuto()}>
                    Got it
                  </Button>
                  <Button variant="quiet" onClick={() => void undoAuto()}>
                    Undo
                  </Button>
                </div>
              </div>
            )}
            {suggestions.length > 0 && (
              <div className="mb-4 rounded-card bg-surface p-4 shadow-soft">
                <p className="type-label font-semibold text-ink-muted">
                  {monthName(period, false)} payments
                </p>
                <ul className="mt-2">
                  {suggestions.map((s) => (
                    <li
                      key={s.plan.accountId}
                      className="flex items-baseline justify-between gap-3 py-1.5"
                    >
                      <span className="min-w-0 truncate">{s.name}</span>
                      <span className="shrink-0 money text-ink-muted">
                        {formatCents(s.beforeCents, { whole: true })} →{' '}
                        <span className="text-ink">
                          {formatCents(s.afterCents, { whole: true })}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
                {error && <p className="mt-2 text-clay">{error}</p>}
                <div className="mt-3 flex gap-2">
                  <Button onClick={apply}>Apply</Button>
                  <Button variant="quiet" onClick={() => void skip()}>
                    Skip
                  </Button>
                </div>
              </div>
            )}
            {hasStudent && student.debtFreePeriod && student.totalOwedByMonth.length > 2 && (
              <>
                <div>
                  <Chart
                    kind="line"
                    label="Student loans still owed"
                    points={chartPoints(student, period)}
                  />
                </div>
              </>
            )}
          </>
        }
        facts={hasStudent ? <>{savings(student)}</> : undefined}
        related={[
          ...(hasStudent
            ? [{ title: 'Student loans', children: <div>{byName(student.rows).map(loanRow)}</div> }]
            : []),
        ]}
      />
      <Sheet
        open={managing}
        title={settingsView === 'setup' ? 'Set up' : 'What if'}
        onClose={() => setManaging(false)}
      >
        {settingsView === 'setup' ? (
          <>
            <div className="overflow-hidden rounded-card bg-surface px-4">
              <EditRow
                label="Extra per month"
                field={
                  <MoneyField
                    label="Extra per month"
                    cents={current.extraCents}
                    onCommit={(c) => edit({ extraCents: c })}
                  />
                }
              />
              <EditRow
                label="Extra goes to"
                field={
                  <Segmented
                    label="Extra goes to"
                    value={current.strategy}
                    options={[
                      { id: 'snowball', label: 'Smallest' },
                      { id: 'avalanche', label: 'Highest rate' },
                    ]}
                    onChange={(strategy) => edit({ strategy })}
                  />
                }
              />
              <EditRow
                label="Apply payments when they post"
                field={
                  <Toggle
                    label="Apply payments when they post"
                    on={current.autoApply}
                    onChange={(autoApply) => edit({ autoApply })}
                  />
                }
              />
              <EditRow
                label="Freed payments move on"
                field={
                  <Toggle
                    label="Freed payments move on"
                    on={current.rollForward}
                    onChange={(rollForward) => edit({ rollForward })}
                  />
                }
              />
            </div>
            <div className="mt-4">
              <Button
                variant="quiet"
                onClick={() => {
                  setManaging(false);
                  openAdd();
                }}
              >
                Add a loan
              </Button>
            </div>
          </>
        ) : (
          <WhatIf
            loans={planLoans(plan, live, 'student')}
            plan={plan}
            period={period}
            onApply={edit}
          />
        )}
      </Sheet>
      {sheets}
    </>
  );
}
