import { describe, expect, it } from 'vitest';
import { briefNotesMonth, briefNotesPrompt, isLastDayOfMonth } from './briefNotes';

describe('last-day brief notes prompt', () => {
  it('knows the last day, leap years included', () => {
    expect(isLastDayOfMonth('2026-12-31')).toBe(true);
    expect(isLastDayOfMonth('2026-11-30')).toBe(true);
    expect(isLastDayOfMonth('2028-02-29')).toBe(true);
    expect(isLastDayOfMonth('2027-02-28')).toBe(true);
    expect(isLastDayOfMonth('2028-02-28')).toBe(false);
    expect(isLastDayOfMonth('2026-12-30')).toBe(false);
  });

  it('files a note under this month on the last day, last month otherwise', () => {
    expect(briefNotesMonth('2026-12-31')).toBe('2026-12');
    expect(briefNotesMonth('2027-01-01')).toBe('2026-12');
    expect(briefNotesMonth('2026-12-15')).toBe('2026-11');
  });

  it('asks only on the last day, and not once a kept note exists', () => {
    expect(briefNotesPrompt('2026-12-30', [])).toBeNull();
    expect(briefNotesPrompt('2026-12-31', [])).toBe('2026-12');
    expect(briefNotesPrompt('2026-12-31', [{ month: '2026-12', status: 'kept' }])).toBeNull();
    expect(briefNotesPrompt('2026-12-31', [{ month: '2026-11', status: 'kept' }])).toBe('2026-12');
    expect(briefNotesPrompt('2026-12-31', [{ month: '2026-12', status: 'dismissed' }])).toBe(
      '2026-12',
    );
  });
});
