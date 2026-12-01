import { describe, expect, it } from 'vitest';
import { buildPeriodView, type ViewCategoryInput } from './view';

const cat = (o: Partial<ViewCategoryInput> & { categoryId: string }): ViewCategoryInput => ({
  groupKind: 'expense',
  rolloverPolicy: 'roll',
  spendShape: 'linear',
  typicalPostDay: null,
  carriedInCents: 0,
  plannedCents: 0,
  spentCents: 0,
  ...o,
});

describe('buildPeriodView', () => {
  it('composes category math, pace, pool and totals', () => {
    const v = buildPeriodView({
      periodId: '2026-09',
      today: '2026-09-15',
      expectedIncomeCents: 500_000,
      categories: [
        cat({
          categoryId: 'eat',
          carriedInCents: -4_000,
          plannedCents: 30_000,
          spentCents: 18_200,
        }),
        cat({
          categoryId: 'rent',
          spendShape: 'fixed',
          rolloverPolicy: 'return_to_pool',
          plannedCents: 150_000,
          spentCents: 150_000,
        }),
        cat({ categoryId: 'phone', spendShape: 'fixed', plannedCents: 8_000 }),
        cat({ categoryId: 'pay', groupKind: 'income', spentCents: -260_000 }),
      ],
    });
    expect(v.pace).toEqual({ elapsedDays: 15, totalDays: 30 });
    expect(v.poolCents).toBe(500_000 - 188_000);
    expect(v.actualIncomeCents).toBe(260_000);
    expect(v.totals).toEqual({
      plannedCents: 188_000,
      availableCents: 184_000,
      spentCents: 168_200,
      remainingCents: 15_800,
    });

    const [eat, rent, phone, pay] = v.categories;
    expect(eat).toMatchObject({
      availableCents: 26_000,
      remainingCents: 7_800,
      pace: { expectedSpentCents: 13_000, status: 'over' },
    });
    expect(rent?.pace).toMatchObject({ expectedSpentCents: 150_000, status: 'on', tick: null });
    expect(phone?.pace).toMatchObject({ expectedSpentCents: 0, status: 'on' });
    expect(pay?.pace).toBeNull();
  });

  it('an empty period: pool equals income, nothing divides by zero (edge 14)', () => {
    const v = buildPeriodView({
      periodId: '2026-02',
      today: '2026-02-01',
      expectedIncomeCents: 520_000,
      categories: [],
    });
    expect(v.poolCents).toBe(520_000);
    expect(v.totals).toEqual({
      plannedCents: 0,
      availableCents: 0,
      spentCents: 0,
      remainingCents: 0,
    });
  });

  it('the pool uses income as planned on the income line, not what has landed or the stored figure', () => {
    const v = buildPeriodView({
      periodId: '2026-10',
      today: '2026-10-02',
      expectedIncomeCents: 0,
      categories: [
        cat({ categoryId: 'pay', groupKind: 'income', plannedCents: 1_068_400, spentCents: 0 }),
        cat({ categoryId: 'rent', spendShape: 'fixed', plannedCents: 1_008_200 }),
      ],
    });
    expect(v.expectedIncomeCents).toBe(1_068_400);
    expect(v.poolCents).toBe(60_200);
  });

  it('savings commitment: reserved in the pool, shown once, never spending (net draw-down case)', () => {
    const v = buildPeriodView({
      periodId: '2026-11',
      today: '2026-11-20',
      expectedIncomeCents: 500_000,
      categories: [
        cat({ categoryId: 'eat', plannedCents: 30_000, spentCents: 10_000 }),
        // Deposited 841, withdrew 1,400: net spent = -559.
        cat({ categoryId: 'sav', isSavings: true, plannedCents: 100_000, spentCents: -55_900 }),
      ],
    });
    expect(v.poolCents).toBe(500_000 - 30_000 - 100_000);
    expect(v.totals).toEqual({
      plannedCents: 30_000,
      availableCents: 30_000,
      spentCents: 10_000,
      remainingCents: 20_000,
    });
    expect(v.savings).toEqual({
      plannedCents: 100_000,
      netMovedCents: -55_900,
      withdrawnCents: 0,
    });
  });

  it('money withdrawn from savings funds the month: it adds to the pool, not to income', () => {
    const v = buildPeriodView({
      periodId: '2026-11',
      today: '2026-11-20',
      expectedIncomeCents: 500_000,
      savingsWithdrawnCents: 140_000,
      categories: [
        cat({ categoryId: 'home', plannedCents: 47_500, spentCents: 187_500 }),
        cat({ categoryId: 'sav', isSavings: true, plannedCents: 100_000, spentCents: -55_900 }),
      ],
    });
    expect(v.poolCents).toBe(500_000 - 47_500 - 100_000 + 140_000);
    expect(v.expectedIncomeCents).toBe(500_000);
    expect(v.savings.withdrawnCents).toBe(140_000);
  });

  it('ignores a withdrawal figure when no category is savings', () => {
    const v = buildPeriodView({
      periodId: '2026-11',
      today: '2026-11-20',
      expectedIncomeCents: 100_000,
      savingsWithdrawnCents: 5_000,
      categories: [cat({ categoryId: 'eat', plannedCents: 30_000 })],
    });
    expect(v.poolCents).toBe(70_000);
  });
});
