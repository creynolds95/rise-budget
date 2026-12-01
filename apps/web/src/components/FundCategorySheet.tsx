import type { SavingsAssignment } from '@rise/shared/schemas';
import { useState } from 'react';
import { ApiError, api } from '../lib/api';
import { shortDate } from '../lib/dates';
import { formatCents } from '../lib/money';
import { useCategories, useInvalidateMoney } from '../lib/queries';
import { CategoryPicker } from './CategoryPicker';
import { Button } from './primitives/Button';
import { MoneyField } from './primitives/MoneyField';
import { Sheet } from './primitives/Sheet';

/** The savings withdrawal being assigned: what left savings (positive) and when. */
export interface Withdrawal {
  txnId: string;
  amountCents: number;
  postedAt: string;
}

/**
 * Optional: say which category a savings withdrawal paid for. Two steps (pick, then confirm
 * the amount) because it raises that category's plan for the month by the amount, and
 * nothing about the owner's money changes without a confirm. Re-assigning replaces the old one.
 */
export function FundCategorySheet({
  withdrawal,
  existing,
  onClose,
}: {
  withdrawal: Withdrawal | null;
  existing?: SavingsAssignment | undefined;
  onClose: () => void;
}) {
  const categories = useCategories().data ?? [];
  const invalidate = useInvalidateMoney();
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [cents, setCents] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const picked = categories.find((c) => c.id === categoryId);
  const close = () => {
    setCategoryId(null);
    setCents(null);
    setError(null);
    onClose();
  };
  if (!withdrawal) return null;
  const amount = cents ?? existing?.amountCents ?? withdrawal.amountCents;
  const valid = amount > 0 && amount <= withdrawal.amountCents;

  return (
    <>
      <CategoryPicker
        open={!categoryId}
        title="Fund a category"
        onPick={(id) => {
          setError(null);
          setCategoryId(id);
        }}
        onClose={close}
      />
      <Sheet open={Boolean(picked)} title="Fund a category" onClose={close}>
        {picked && (
          <>
            <p className="text-ink-muted">
              {formatCents(withdrawal.amountCents)} left savings on {shortDate(withdrawal.postedAt)}
              . Assigning raises {picked.name}&rsquo;s plan for that month by the amount below.
              Remove it any time to undo.
            </p>
            <label className="mt-4 flex items-center justify-between gap-3">
              <span className="type-label text-ink-muted">Amount</span>
              <MoneyField draft label="Amount to assign" cents={amount} onCommit={setCents} />
            </label>
            {!valid && (
              <p className="mt-2 text-clay">
                Enter an amount up to {formatCents(withdrawal.amountCents)}.
              </p>
            )}
            {error && <p className="mt-2 text-clay">{error}</p>}
            <Button
              className="mt-6 w-full"
              disabled={!valid || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await api('PUT', '/savings-assignments', {
                    txnId: withdrawal.txnId,
                    categoryId: picked.id,
                    amountCents: amount,
                  });
                  await invalidate();
                  close();
                } catch (e) {
                  setError(e instanceof ApiError ? e.message : 'Could not assign.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              Assign {formatCents(amount)} to {picked.name}
            </Button>
            <Button variant="quiet" className="mt-2 w-full" onClick={() => setCategoryId(null)}>
              Pick another
            </Button>
          </>
        )}
      </Sheet>
    </>
  );
}

/** Takes an assignment back out: its plan raise comes out with it. */
export async function removeAssignment(id: string): Promise<void> {
  await api('DELETE', `/savings-assignments/${id}`);
}
