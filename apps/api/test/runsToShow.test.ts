import { describe, expect, it } from 'vitest';
import { runsToShow } from '../src/lib/dates';

const mk = (n: number, hourUtc = 15) =>
  Array.from({ length: n }, (_, i) => ({
    started_at: `2026-12-01T${String(hourUtc).padStart(2, '0')}:${String(59 - i).padStart(2, '0')}:00.000Z`,
  }));

describe('runsToShow', () => {
  const now = new Date('2026-12-01T20:00:00Z'); // 2pm Central
  it('keeps every run from the local day when there are more than 10', () => {
    expect(runsToShow(mk(18), 'America/Chicago', 10, now)).toHaveLength(18);
  });
  it('shows at least 10 on a quiet day', () => {
    expect(
      runsToShow(mk(14), 'America/Chicago', 10, new Date('2026-12-05T20:00:00Z')),
    ).toHaveLength(10);
  });
  it('uses the local day, not UTC (11pm Central is already tomorrow in UTC)', () => {
    const late = [{ started_at: '2026-12-02T04:30:00.000Z' }, ...mk(12, 16)];
    expect(runsToShow(late, 'America/Chicago', 5, new Date('2026-12-02T05:00:00Z'))).toHaveLength(
      13,
    );
  });
});
