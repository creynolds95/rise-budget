import { describe, expect, it } from 'vitest';
import {
  HOME_VALUE_MAX_SWING,
  callsThisMonth,
  decideHomeValue,
  formatPropertyAddress,
  isScheduledDay,
  needsScheduledRefresh,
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
  it('hard-stops at 50 a month and resets the next month', () => {
    const used = (n: number) => Array.from({ length: n }, () => '2026-12-02');
    expect(refreshAllowed(used(49), '2026-12-08')).toBe(true);
    expect(refreshAllowed(used(50), '2026-12-08')).toBe(false);
    expect(refreshAllowed(used(50), '2027-01-02')).toBe(true);
  });
});

describe('isScheduledDay', () => {
  it.each(['2026-12-05', '2026-12-10', '2026-12-15', '2026-12-20', '2026-12-25', '2026-12-31'])(
    '%s runs',
    (d) => expect(isScheduledDay(d)).toBe(true),
  );
  it.each(['2026-12-01', '2026-12-08', '2026-12-30', '2026-12-26'])('%s does not', (d) =>
    expect(isScheduledDay(d)).toBe(false),
  );
  it('uses the real last day of short months and leap years', () => {
    expect(isScheduledDay('2026-02-28')).toBe(true);
    expect(isScheduledDay('2026-02-27')).toBe(false);
    expect(isScheduledDay('2028-02-29')).toBe(true);
    expect(isScheduledDay('2028-02-28')).toBe(false);
    expect(isScheduledDay('2026-04-30')).toBe(true);
  });
});

describe('needsScheduledRefresh', () => {
  const base = {
    auto: true,
    address: '1 Main St',
    city: 'Springfield',
    state: 'ST',
    zip: '00000',
    calls: [] as string[],
  };
  it('runs on a scheduled day when on and addressed', () => {
    expect(needsScheduledRefresh(base, '2026-12-10')).toBe(true);
  });
  it('skips other days, off, no address, already asked today, or at the cap', () => {
    expect(needsScheduledRefresh(base, '2026-12-08')).toBe(false);
    expect(needsScheduledRefresh({ ...base, auto: false }, '2026-12-10')).toBe(false);
    expect(needsScheduledRefresh({ ...base, address: ' ' }, '2026-12-10')).toBe(false);
    expect(needsScheduledRefresh({ ...base, calls: ['2026-12-10'] }, '2026-12-10')).toBe(false);
    const full = Array.from({ length: 50 }, () => '2026-12-02');
    expect(needsScheduledRefresh({ ...base, calls: full }, '2026-12-10')).toBe(false);
  });
});

describe('formatPropertyAddress', () => {
  const ok = { address: ' 1 Main St ', city: 'Springfield', state: 'st', zip: '00000' };
  it('joins the parts the way the service wants', () => {
    expect(formatPropertyAddress(ok)).toBe('1 Main St, Springfield, ST 00000');
  });
  it.each([
    { address: '' },
    { city: ' ' },
    { state: 'S' },
    { state: 'Texas' },
    { zip: '1234' },
    { zip: '1234a' },
  ])('is null when incomplete: %j', (bad) => {
    expect(formatPropertyAddress({ ...ok, ...bad })).toBeNull();
  });
});
