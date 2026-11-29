import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { DashboardTile } from '@rise/shared/schemas';
import { api } from '../lib/api';
import {
  applySection,
  PANEL_CAP,
  PANEL_LABELS,
  sectionRows,
  TILE_LABELS,
  type DashboardSection,
} from '../lib/dashboard';
import { useIsDesktop } from '../lib/media';
import { useMe } from '../lib/queries';
import { Sheet } from './primitives/Sheet';
import { Sortable } from './primitives/Sortable';
import { Toggle } from './primitives/Toggle';

/** Six dots: the handle to pick a row up by. */
function Grip() {
  return (
    <svg aria-hidden width="14" height="20" viewBox="0 0 14 20" className="fill-current">
      {[3, 10, 17].flatMap((y) =>
        [3, 11].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" />),
      )}
    </svg>
  );
}

/** One group of rows: its own drag-to-reorder list and switches. */
function SectionList({
  heading,
  note,
  section,
  phone,
  saved,
  save,
}: {
  heading: string;
  note: string;
  section: DashboardSection;
  phone: boolean;
  saved: DashboardTile[] | null;
  save: (next: DashboardTile[]) => void;
}) {
  const { all, shown } = sectionRows(saved, section, phone);
  const label = (t: DashboardTile) =>
    (section === 'panel' ? PANEL_LABELS[t] : null) ?? TILE_LABELS[t];
  const commit = (order: readonly DashboardTile[], on: ReadonlySet<DashboardTile>) =>
    save(applySection(saved, section, phone, order, on));
  return (
    <section className="mb-5">
      <h3 className="type-label text-ink-muted">{heading}</h3>
      <p className="mb-2 type-caption text-ink-faint">{note}</p>
      <Sortable
        items={all.map((id) => ({ id }))}
        onReorder={(ids) => commit(ids as DashboardTile[], shown)}
        className="list-none overflow-hidden rounded-card bg-surface shadow-soft"
      >
        {({ id }, grip) => {
          const tile = id as DashboardTile;
          return (
            <div className="flex min-h-14 items-center border-b border-hairline pr-4 last:border-b-0">
              <span
                {...(grip as object)}
                role="button"
                aria-label={`Drag ${label(tile)} to reorder`}
                className="flex size-11 shrink-0 items-center justify-center text-ink-faint"
              >
                <Grip />
              </span>
              <span className="min-w-0 flex-1 truncate">{label(tile)}</span>
              <Toggle
                label={label(tile)}
                on={shown.has(tile)}
                disabled={section === 'panel' && !shown.has(tile) && shown.size >= PANEL_CAP}
                onChange={(on) =>
                  commit(all, new Set(on ? [...shown, tile] : [...shown].filter((t) => t !== tile)))
                }
              />
            </div>
          );
        }}
      </Sortable>
    </section>
  );
}

/**
 * Show, hide and reorder the Dashboard, in two sections that match the phone screen: the
 * full-width blocks on top and the tabs of the panel below. Every change saves as it's made.
 */
export function CustomizeDashboard({ open, onClose }: { open: boolean; onClose: () => void }) {
  const me = useMe().data;
  const phone = !useIsDesktop();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (dashboard: DashboardTile[]) => api('PATCH', '/me/settings', { dashboard }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }),
  });
  const saved = me?.settings.dashboard ?? null;
  const common = { phone, saved, save: (next: DashboardTile[]) => save.mutate(next) };
  return (
    <Sheet open={open} title="Customize dashboard" onClose={onClose}>
      <SectionList heading="Top" note="Full-width tiles" section="top" {...common} />
      <SectionList
        heading="Bottom panel"
        note={`Up to ${PANEL_CAP} tabs. All off hides the panel.`}
        section="panel"
        {...common}
      />
      {!phone && (
        <SectionList
          heading="More"
          note="Shown on the desktop list only"
          section="more"
          {...common}
        />
      )}
    </Sheet>
  );
}
