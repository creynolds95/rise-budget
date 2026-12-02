import { describe, expect, it } from 'vitest';
import { detectVariableBill } from './variable';

const o = (date: string, amountCents: number, categoryId: string | null = 'cat-util') => ({
  date,
  amountCents,
  categoryId,
});

describe('detectVariableBill', () => {
  // Made-up utility billed on the 3rd Wednesday, amount different every month. One month skipped.
  const water = [
    o('2026-04-15', 8449),
    o('2026-05-20', 13228),
    o('2026-06-17', 5197),
    o('2026-07-15', 9511),
    o('2026-08-19', 22159),
    o('2026-10-21', 18136),
    o('2026-11-18', 9511),
  ];
  it('finds the nth weekday of the month and predicts the next one', () => {
    const b = detectVariableBill(water, '2026-12-02');
    expect(b?.pattern).toEqual({ kind: 'nth-weekday', weekday: 3, nth: 3 });
    expect(b?.nextExpectedDate).toBe('2026-12-16');
    expect(b?.categoryId).toBe('cat-util');
  });
  it('uses the median of the last three amounts as the typical amount', () => {
    expect(detectVariableBill(water, '2026-12-02')?.typicalAmountCents).toBe(18136);
  });

  // Charged around the 29th-30th: a day-of-month window, moved to the next business day.
  const energy = [
    o('2026-04-30', 14434),
    o('2026-05-29', 14958),
    o('2026-06-29', 22059),
    o('2026-07-30', 28659),
    o('2026-08-28', 31988),
    o('2026-10-29', 27473),
  ];
  it('finds a day-of-month window and moves a weekend to the next business day', () => {
    const b = detectVariableBill(energy, '2026-11-02');
    expect(b?.pattern).toEqual({ kind: 'day-window', day: 29 });
    // 2026-11-29 is a Sunday.
    expect(b?.nextExpectedDate).toBe('2026-11-30');
  });
  it('clamps a late day to a short month', () => {
    const feb = [
      o('2026-09-30', 10000),
      o('2026-10-29', 12000),
      o('2026-11-30', 9000),
      o('2026-12-29', 15000),
      o('2027-01-29', 11000),
    ];
    const b = detectVariableBill(feb, '2027-02-02');
    expect(b?.nextExpectedDate).toBe('2027-03-01'); // Feb 29 clamps to the 28th (Sunday) -> Mon Mar 1
  });

  it('needs five charges', () => {
    expect(detectVariableBill(water.slice(-4), '2026-12-02')).toBeNull();
  });
  it('needs a steady date: a scattered merchant is not a bill', () => {
    const scattered = [
      o('2026-06-03', 1000),
      o('2026-07-19', 1500),
      o('2026-08-08', 900),
      o('2026-09-27', 2200),
      o('2026-10-12', 1300),
    ];
    expect(detectVariableBill(scattered, '2026-11-02')).toBeNull();
  });
  it('rejects two charges in one month (that is shopping, not a bill)', () => {
    const twice = [...energy, o('2026-10-05', 3000)];
    expect(detectVariableBill(twice, '2026-11-02')).toBeNull();
  });
  it('drops a merchant that has not charged in over two months', () => {
    expect(detectVariableBill(energy, '2027-01-15')).toBeNull();
  });
  it('is only for bills: money in is never a variable bill', () => {
    expect(
      detectVariableBill(
        energy.map((x) => ({ ...x, amountCents: -x.amountCents })),
        '2026-11-02',
      ),
    ).toBeNull();
  });
  it('leaves the category empty unless two charges share it', () => {
    const one = energy.map((x, i) => ({ ...x, categoryId: i === 5 ? 'cat-a' : null }));
    expect(detectVariableBill(one, '2026-11-02')?.categoryId).toBeNull();
  });
  it('has no category when none of the charges were filed', () => {
    const none = energy.map((x) => ({ ...x, categoryId: null }));
    expect(detectVariableBill(none, '2026-11-02')?.categoryId).toBeNull();
  });
});
