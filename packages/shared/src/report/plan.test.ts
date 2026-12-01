import { describe, expect, it } from 'vitest';
import {
  budgetPicture,
  classifyCategory,
  compareBudget,
  householdFacts,
  ownHistory,
  rateBp,
  splitRows,
  trailingRateBp,
} from './index';

// Every figure below is invented.
describe('classifyCategory', () => {
  it('keeps savings and retirement out of spending, and debt payments apart', () => {
    expect(classifyCategory('Savings')).toBe('savings');
    expect(classifyCategory('Emergency Fund')).toBe('savings');
    expect(classifyCategory('Roth IRA')).toBe('retirement');
    expect(classifyCategory('401k')).toBe('retirement');
    expect(classifyCategory('Mortgage')).toBe('debt');
    expect(classifyCategory('Student Loans')).toBe('debt');
    expect(classifyCategory('Groceries')).toBe('spending');
    expect(classifyCategory('Auto Insurance')).toBe('spending');
  });
  it('splits rows into the four', () => {
    expect(
      splitRows([
        { name: 'Groceries', cents: 100 },
        { name: 'Mortgage', cents: 200 },
        { name: 'Savings', cents: 30 },
        { name: 'IRA', cents: 4 },
        { name: 'Gym', cents: 5 },
      ]),
    ).toEqual({ spendingCents: 105, debtPaymentCents: 200, savingsCents: 30, retirementCents: 4 });
  });
});

describe('savings rate', () => {
  it('is a share of income in basis points, null without income', () => {
    expect(rateBp(184_000, 1_000_000)).toBe(1_840);
    expect(rateBp(5, 0)).toBeNull();
  });
  it('averages as total over total, so a thin month cannot swing it', () => {
    expect(
      trailingRateBp([
        { totalCents: 100_000, incomeCents: 1_000_000 },
        { totalCents: 0, incomeCents: 10_000 },
      ]),
    ).toBe(990);
    expect(trailingRateBp([])).toBeNull();
  });
});

describe('compareBudget', () => {
  it('counts only categories with a plan, and names the ones well over it', () => {
    const b = compareBudget([
      { name: 'Groceries', plannedCents: 60_000, spentCents: 87_000 },
      { name: 'Dining', plannedCents: 20_000, spentCents: 11_000 },
      { name: 'Coffee', plannedCents: 5_000, spentCents: 5_900 },
      { name: 'Gifts', plannedCents: 0, spentCents: 9_000 },
    ]);
    expect(b).toEqual({
      plannedCents: 85_000,
      spentCents: 103_900,
      over: [{ name: 'Groceries', plannedCents: 60_000, spentCents: 87_000 }],
    });
  });
});

describe('householdFacts', () => {
  it('names loan kinds still owed and childcare, without amounts', () => {
    expect(
      householdFacts(
        [
          { label: 'Mortgage', owedCents: 100 },
          { label: 'Student loans', owedCents: 100 },
          { label: 'Other loans', owedCents: 0 },
        ],
        ['Groceries', 'Daycare'],
      ),
    ).toEqual(['a mortgage', 'student loans', 'childcare costs']);
  });
  it('skips paid-off loans and finds children from other names', () => {
    expect(householdFacts([{ label: 'Student loans', owedCents: 0 }], ['Kids clothes'])).toEqual([
      'children',
    ]);
    expect(householdFacts([], ['Groceries'])).toEqual([]);
  });
});

describe('budgetPicture', () => {
  it('gives shares of income, with childcare only when present', () => {
    const cats = [
      { name: 'Mortgage', cents: 200_000 },
      { name: 'Electric', cents: 20_000 },
      { name: 'Daycare', cents: 100_000 },
    ];
    expect(
      budgetPicture(1_000_000, { spendingCents: 500_000, debtPaymentCents: 250_000 }, cats),
    ).toEqual({ spendingBp: 5000, debtPaymentsBp: 2500, housingBp: 200, childcareBp: 1000 });
    expect(budgetPicture(0, { spendingCents: 1, debtPaymentCents: 1 }, []).spendingBp).toBeNull();
    expect(
      budgetPicture(100, { spendingCents: 1, debtPaymentCents: 1 }, []).childcareBp,
    ).toBeNull();
  });
});

describe('ownHistory', () => {
  it('names a net worth streak and a category at its extreme, ignoring thin history', () => {
    const cats = [
      { name: 'Groceries', cents: 90_000, trend: [50_000, 60_000, 70_000, 90_000] },
      { name: 'Dining out', cents: 10_000, trend: [30_000, 25_000, 20_000, 10_000] },
      { name: 'Gym', cents: 90_000, trend: [10, 90_000] },
    ];
    expect(ownHistory([100, 200, 300, 400], cats)).toEqual([
      'Net worth has risen 3 months in a row.',
      'Groceries is its highest in 4 months.',
      'Dining out is its lowest in 4 months.',
    ]);
    expect(ownHistory([300, 200, 250], [])).toEqual([]);
  });
});
