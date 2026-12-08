import { describe, expect, it } from 'vitest';
import {
  HOME_VALUE_MAX_SWING,
  MANUAL_REFRESHES_PER_MONTH,
  callsThisMonth,
  decideHomeValue,
  needsMonthlyRefresh,
  parseAvmPrice,
  refreshAllowed,
} from './homevalue';

describe('parseAvmPrice', () => {
  it('turns a whole-dollar price into cents', () => {
    expect(parseAvmPrice({ price: 412_000 })).toBe(41_200_000);
  });
  it('rounds a fractional price to whole dollars first, never floats', () => {
    expect(parseAvmPrice({ price: 412_000.6 })).toBe(41_200_100);
    expect(Number.isInteger(parseAvmPrice({ price: 99.99 }))).toBe(true);
  });
  it.each([
    null,
    undefined,
    'x',
    {},
    { price: 0 },
    { price: -5 },
    { price: '400000' },
    { price: NaN },
  ])('rejects %j', (v) => expect(parseAvmPrice(v)).toBeNull());
});

describe('decideHomeValue', () => {
  it('applies a first value', () => {
    expect(decideHomeValue(null, 30_000_000)).toBe('apply');
    expect(decideHomeValue(0, 30_000_000)).toBe('apply');
  });
  it('reports unchanged when equal', () => {
    expect(decideHomeValue(30_000_000, 30_000_000)).toBe('unchanged');
  });
  it('applies a normal move and holds a big swing for the owner', () => {
    expect(decideHomeValue(30_000_000, 31_000_000)).toBe('apply');
    const edge = Math.round(30_000_000 * (1 + HOME_VALUE_MAX_SWING));
    expect(decideHomeValue(30_000_000, edge)).toBe('apply');
    expect(decideHomeValue(30_000_000, edge + 1)).toBe('hold');
    expect(decideHomeValue(30_000_000, 10_000_000)).toBe('hold');
  });
});

describe('call budget', () => {
  const calls = ['2026-11-30', '2026-12-01', '2026-12-04'];
  it('counts only this UTC month', () => {
    expect(callsThisMonth(calls, '2026-12-08')).toBe(2);
  });
  it('allows a few refreshes a month, well under the plan cap', () => {
    expect(refreshAllowed([], '2026-12-08')).toBe(true);
    const used = Array.from({ length: MANUAL_REFRESHES_PER_MONTH }, () => '2026-12-02');
    expect(refreshAllowed(used, '2026-12-08')).toBe(false);
    expect(refreshAllowed(used, '2027-01-02')).toBe(true);
  });
  it('scheduled retries stop at the same cap', () => {
    const used = Array.from({ length: MANUAL_REFRESHES_PER_MONTH }, () => '2026-12-02');
    expect(
      needsMonthlyRefresh(
        { auto: true, address: 'x', calls: used, lastOkMonth: null },
        '2026-12-08',
      ),
    ).toBe(false);
  });
});

describe('needsMonthlyRefresh', () => {
  const base = { auto: true, address: '1 Main St', calls: [], lastOkMonth: null as string | null };
  it('runs when on, addressed and not yet updated this month', () => {
    expect(needsMonthlyRefresh(base, '2026-12-08')).toBe(true);
    expect(needsMonthlyRefresh({ ...base, lastOkMonth: '2026-11' }, '2026-12-08')).toBe(true);
  });
  it('skips when updated this month, off, or no address', () => {
    expect(needsMonthlyRefresh({ ...base, lastOkMonth: '2026-12' }, '2026-12-08')).toBe(false);
    expect(needsMonthlyRefresh({ ...base, auto: false }, '2026-12-08')).toBe(false);
    expect(needsMonthlyRefresh({ ...base, address: ' ' }, '2026-12-08')).toBe(false);
  });
});
