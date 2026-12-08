import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { MONTHLY_REQUEST_CAP, formatPropertyAddress } from '@rise/shared/homevalue';
import { Button } from '../components/primitives/Button';
import { MoneyText } from '../components/primitives/MoneyText';
import { EditRow } from '../components/primitives/Rows';
import { Toggle } from '../components/primitives/Toggle';
import { api } from '../lib/api';
import { DEFAULT_DEBT_PLAN } from '../lib/debt';
import { useAccounts, useMe } from '../lib/queries';

const field =
  'inline-flex min-h-11 items-center rounded-input border border-hairline bg-surface px-3 focus-within:border-sage-600';
type Parts = { address: string; city: string; state: string; zip: string };

/** The saved address as one line with Edit; the four boxes only while it is being entered. */
function AddressSection({
  hv,
  saving,
  onSave,
}: {
  hv: Parts;
  saving: boolean;
  onSave: (v: Parts) => Promise<unknown>;
}) {
  const saved = formatPropertyAddress(hv);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Parts>(hv);
  const open = editing || !saved;
  const set = (k: keyof Parts) => (v: string) => setDraft((d) => ({ ...d, [k]: v }));
  const valid = formatPropertyAddress(draft) !== null;
  if (!open) {
    return (
      <div>
        <span className="type-label font-semibold text-ink-muted">Property address</span>
        <div className="mt-1 flex items-center justify-between gap-3">
          <span className="min-w-0">{saved}</span>
          <Button
            onClick={() => {
              setDraft(hv);
              setEditing(true);
            }}
          >
            Edit
          </Button>
        </div>
      </div>
    );
  }
  return (
    <fieldset className="space-y-3">
      <legend className="type-label font-semibold text-ink-muted">Property address</legend>
      <AddressBox label="Street" value={draft.address} onChange={set('address')} />
      <AddressBox label="City" value={draft.city} onChange={set('city')} />
      <div className="flex gap-3">
        <AddressBox
          label="State"
          value={draft.state}
          max={2}
          width="w-24"
          onChange={set('state')}
        />
        <AddressBox label="ZIP" value={draft.zip} max={5} numeric onChange={set('zip')} />
      </div>
      <div className="flex gap-2">
        <Button
          disabled={!valid || saving}
          onClick={() =>
            onSave({
              address: draft.address.trim(),
              city: draft.city.trim(),
              state: draft.state.trim().toUpperCase(),
              zip: draft.zip.trim(),
            }).then(() => setEditing(false))
          }
        >
          Save address
        </Button>
        {saved && <Button onClick={() => setEditing(false)}>Cancel</Button>}
      </div>
    </fieldset>
  );
}

function AddressBox({
  label,
  value,
  onChange,
  max = 200,
  width = 'w-full',
  numeric = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  max?: number;
  width?: string;
  numeric?: boolean;
}) {
  return (
    <label className={`block ${width}`}>
      <span className="type-caption text-ink-muted">{label}</span>
      <span className={`${field} mt-1 flex w-full`}>
        <input
          aria-label={label}
          autoComplete="off"
          maxLength={max}
          inputMode={numeric ? 'numeric' : 'text'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-full bg-transparent outline-none"
        />
      </span>
    </label>
  );
}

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
  const done = () =>
    qc
      .invalidateQueries({ queryKey: ['me'] })
      .then(() => qc.invalidateQueries({ queryKey: ['accounts'] }));
  const patch = useMutation({
    mutationFn: (homeValue: {
      address?: string;
      city?: string;
      state?: string;
      zip?: string;
      auto?: boolean;
    }) => api('PATCH', '/me/settings', { homeValue }),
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
      <AddressSection hv={hv} saving={patch.isPending} onSave={(v) => patch.mutateAsync(v)} />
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
        disabled={refresh.isPending || !formatPropertyAddress(hv) || used >= MONTHLY_REQUEST_CAP}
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
