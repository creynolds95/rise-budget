import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { MONTHLY_REQUEST_CAP } from '@rise/shared/homevalue';
import { Button } from '../components/primitives/Button';
import { MoneyText } from '../components/primitives/MoneyText';
import { EditRow } from '../components/primitives/Rows';
import { Toggle } from '../components/primitives/Toggle';
import { api } from '../lib/api';
import { DEFAULT_DEBT_PLAN } from '../lib/debt';
import { useAccounts, useMe } from '../lib/queries';

const field =
  'inline-flex min-h-11 items-center rounded-input border border-hairline bg-surface px-3 focus-within:border-sage-600';
const today7 = () => new Date().toISOString().slice(0, 7);

/** Monthly home value from a valuation service: address, on/off, and a capped Refresh now.
 * Shown in Settings and on the Mortgage page. */
export function HomeValueSettings() {
  const me = useMe().data;
  const qc = useQueryClient();
  const hv = me?.settings.homeValue;
  const accounts = (useAccounts().data ?? []).filter(
    (a) => !a.archivedAt && a.source === 'manual' && a.kind !== 'depository',
  );
  const pickedId = me?.settings.debt?.homeValueAccountId ?? null;
  const [address, setAddress] = useState(hv?.address ?? '');
  useEffect(() => setAddress(hv?.address ?? ''), [hv?.address]);
  const done = () =>
    qc
      .invalidateQueries({ queryKey: ['me'] })
      .then(() => qc.invalidateQueries({ queryKey: ['accounts'] }));
  const patch = useMutation({
    mutationFn: (homeValue: { address?: string; auto?: boolean }) =>
      api('PATCH', '/me/settings', { homeValue }),
    onSuccess: done,
  });
  const pick = useMutation({
    mutationFn: (id: string | null) =>
      api('PATCH', '/me/settings', {
        debt: { ...(me?.settings.debt ?? DEFAULT_DEBT_PLAN), homeValueAccountId: id },
      }),
    onSuccess: done,
  });
  const refresh = useMutation({
    mutationFn: () => api('POST', '/me/home-value/refresh'),
    onSuccess: done,
  });
  const answer = useMutation({
    mutationFn: (accept: boolean) => api('POST', '/me/home-value/held', { accept }),
    onSuccess: done,
  });
  if (!hv) return null;
  const used = hv.calls.filter((d) => d.slice(0, 7) === today7()).length;
  return (
    <div className="space-y-4">
      <p className="type-caption text-ink-muted">
        On the 5th, 10th, 15th, 20th, 25th and last day of the month the value is looked up from the
        property address and written to the home value account. Off keeps the value as you set it.
      </p>
      <EditRow
        label="Update monthly"
        field={
          <Toggle label="Update monthly" on={hv.auto} onChange={(auto) => patch.mutate({ auto })} />
        }
      />
      <label className="block">
        <span className="type-label font-semibold text-ink-muted">Home value account</span>
        <span className={`${field} mt-1 flex w-full`}>
          <select
            aria-label="Home value account"
            value={pickedId ?? ''}
            onChange={(e) => pick.mutate(e.target.value || null)}
            className="w-full bg-transparent outline-none"
          >
            <option value="">Choose a manual account</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </span>
        <span className="type-caption text-ink-muted">
          Feeds the account page, net worth, Mortgage equity and Financial Health.
        </span>
      </label>
      <label className="block">
        <span className="type-label font-semibold text-ink-muted">Property address</span>
        <span className={`${field} mt-1 flex w-full`}>
          <input
            aria-label="Property address"
            autoComplete="off"
            maxLength={200}
            placeholder="Street, city, state ZIP"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            onBlur={() =>
              address.trim() !== hv.address && patch.mutate({ address: address.trim() })
            }
            className="w-full bg-transparent outline-none"
          />
        </span>
      </label>
      {hv.held && (
        <div className="rounded-card bg-surface p-3 shadow-soft">
          <p>
            The service says <MoneyText cents={hv.held.valueCents} whole />, a big change. Use it?
          </p>
          <div className="mt-2 flex gap-2">
            <Button onClick={() => answer.mutate(true)}>Use it</Button>
            <Button onClick={() => answer.mutate(false)}>Keep mine</Button>
          </div>
        </div>
      )}
      {hv.last && (
        <p className="type-caption text-ink-muted">
          Last try {hv.last.at.slice(0, 10)}: {hv.last.message}
        </p>
      )}
      <Button
        disabled={refresh.isPending || !hv.address.trim() || used >= MONTHLY_REQUEST_CAP}
        onClick={() => refresh.mutate()}
      >
        Refresh now
      </Button>
      <p className="type-caption text-ink-muted">
        {used} of {MONTHLY_REQUEST_CAP} requests used this month.
      </p>
    </div>
  );
}
