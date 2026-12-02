import { describe, expect, it } from 'vitest';
import {
  applySection,
  comingUpName,
  DEFAULT_TILES,
  paidMerchants,
  sectionRows,
  tileOrder,
  upcomingBills,
  variableUpcoming,
} from './dashboard';

describe('dashboard tiles', () => {
  it('keeps the stock layout until customized, new tiles hidden', () => {
    const { all, shown } = tileOrder(null);
    expect([...shown]).toEqual([...DEFAULT_TILES]);
    expect(all.slice(0, DEFAULT_TILES.length)).toEqual([...DEFAULT_TILES]);
    expect(all).toContain('retirement');
    expect(shown.has('retirement')).toBe(false);
  });

  it('shows saved tiles in their saved order and lists the rest after', () => {
    const { all, shown } = tileOrder(['retirement', 'budget']);
    expect(all.slice(0, 2)).toEqual(['retirement', 'budget']);
    expect(new Set(all).size).toBe(all.length);
    expect(shown.has('surplus')).toBe(false);
  });
});

describe('accounts tile', () => {
  it('is available but hidden until the owner turns it on', () => {
    const { all, shown } = tileOrder(null);
    expect(all).toContain('accounts');
    expect(shown.has('accounts')).toBe(false);
  });
});

describe('phone sections', () => {
  const all = [
    'review',
    'surplus',
    'overBudget',
    'spending',
    'savings',
    'mortgageYear',
    'retirement',
    'budget',
    'accounts',
    'netWorth',
  ] as const;
  it('splits the saved list into top and bottom panel, keeping order', () => {
    const top = sectionRows([...all], 'top', true);
    expect(top.all.slice(0, 5)).toEqual(['review', 'surplus', 'overBudget', 'budget', 'accounts']);
    const panel = sectionRows([...all], 'panel', true);
    expect(panel.all).toEqual(['spending', 'savings', 'mortgageYear', 'retirement', 'debt']);
  });
  it('shows everything on the phone until customized', () => {
    expect(sectionRows(null, 'top', true).shown.size).toBe(5);
    expect(sectionRows(null, 'panel', true).shown.size).toBe(4);
  });
  it('reorders one section without moving the others', () => {
    const next = applySection(
      [...all],
      'panel',
      true,
      ['retirement', 'savings', 'spending', 'mortgageYear'],
      new Set(['retirement', 'savings', 'spending', 'mortgageYear']),
    );
    expect(next).toEqual([
      'review',
      'surplus',
      'overBudget',
      'retirement',
      'savings',
      'spending',
      'mortgageYear',
      'budget',
      'accounts',
      'netWorth',
    ]);
  });
  it('toggles a tab off and on, leaving other tiles alone', () => {
    const off = applySection(
      [...all],
      'panel',
      true,
      ['spending', 'savings', 'mortgageYear', 'retirement'],
      new Set(['spending', 'savings', 'mortgageYear']),
    );
    expect(off).not.toContain('retirement');
    expect(off).toContain('netWorth');
    const on = applySection(
      off,
      'panel',
      true,
      ['spending', 'savings', 'mortgageYear', 'retirement'],
      new Set(['spending', 'savings', 'mortgageYear', 'retirement']),
    );
    expect(on).toContain('retirement');
  });
  it('reads the old mortgage-schedule switch as the Mortgage tab, and clears it when turned off', () => {
    const saved = ['spending', 'mortgageSchedule'] as const;
    expect(sectionRows([...saved], 'panel', true).shown.has('mortgageYear')).toBe(true);
    const off = applySection(
      [...saved],
      'panel',
      true,
      ['spending', 'savings', 'mortgageYear', 'retirement'],
      new Set(['spending']),
    );
    expect(off).toEqual(['spending']);
  });
  it('a first save from the phone keeps the desktop stock tiles', () => {
    const next = applySection(
      null,
      'panel',
      true,
      ['spending', 'savings', 'mortgageYear', 'retirement'],
      new Set(['spending']),
    );
    expect(next).toContain('whereItWent');
    expect(next).toContain('netWorth');
  });
});

describe('upcomingBills', () => {
  // Recurring series store money out as positive, money in as negative.
  const s = (id: string, date: string | null, cents: number, status = 'active') =>
    ({ id, nextExpectedDate: date, expectedAmountCents: cents, status }) as never;
  it('lists bills in the window, soonest first, capped at three, as negatives', () => {
    const out = upcomingBills(
      [
        s('c', '2026-12-12', 8500),
        s('a', '2026-12-01', 195000),
        s('b', '2026-12-08', 12000),
        s('d', '2026-12-10', 5000),
      ],
      '2026-12-01',
    );
    expect(out.map((x) => x.id)).toEqual(['a', 'b', 'd']);
    expect(out.every((x) => x.cents < 0)).toBe(true);
  });
  it('shows a paycheck as positive, not as a bill', () => {
    const out = upcomingBills([s('pay', '2026-12-04', -272700)], '2026-12-01');
    expect(out).toEqual([{ id: 'pay', date: '2026-12-04', cents: 272700 }]);
  });
  it('skips ended series, past dates, far dates and unscheduled ones', () => {
    const out = upcomingBills(
      [
        s('end', '2026-12-05', 1000, 'ended'),
        s('past', '2026-11-30', 1000),
        s('far', '2026-12-20', 1000),
        s('none', null, 1000),
      ],
      '2026-12-01',
    );
    expect(out).toEqual([]);
  });
});

describe('coming up: paid bills and names', () => {
  const s = (id: string, merchant: string, date: string, cents: number) =>
    ({
      id,
      merchantNormalized: merchant,
      nextExpectedDate: date,
      expectedAmountCents: cents,
      status: 'active',
    }) as never;
  it('leaves out a bill the balance already shows, keeps the rest', () => {
    const out = upcomingBills(
      [s('a', 'mortgage co', '2026-12-01', 275000), s('b', 'water', '2026-12-09', 9500)],
      '2026-12-01',
      14,
      3,
      paidMerchants([{ merchant: 'mortgage co', kind: 'expense', inBalance: true }]),
    );
    expect(out.map((x) => x.id)).toEqual(['b']);
  });
  it('only a bill counts as paid, never a paycheck or an unseen bill', () => {
    const set = paidMerchants([
      { merchant: 'employer', kind: 'income', inBalance: true },
      { merchant: 'loan', kind: 'expense', inBalance: false },
      { merchant: 'rent', kind: 'expense' },
    ]);
    expect(set.size).toBe(0);
  });
  it('names a line by its category, else the bank name', () => {
    expect(comingUpName(null, 'Mortgage', 'Benchmark Pmt Mtge Paymt')).toBe('Mortgage');
    expect(comingUpName('Student loan', 'Student Loans', 'Dept Education Student LN')).toBe(
      'Student loan',
    );
    expect(comingUpName(null, undefined, 'Netflix')).toBe('Netflix');
    expect(comingUpName('  ', '  ', 'Netflix')).toBe('Netflix');
  });
});

describe('variableUpcoming', () => {
  const v = (id: string, categoryId: string | null, date: string, typical: number) => ({
    id,
    merchantNormalized: id,
    categoryId,
    typicalAmountCents: typical,
    nextExpectedDate: date,
  });
  const always = () => true;
  it("uses the category's planned amount when it holds only this bill", () => {
    const out = variableUpcoming(
      [v('water', 'util', '2026-12-16', 9000)],
      [],
      new Map([['util', 12000]]),
      always,
    );
    expect(out[0]?.cents).toBe(-12000);
  });
  it('falls back to the typical amount when the category is shared or has no plan', () => {
    const shared = variableUpcoming(
      [v('water', 'util', '2026-12-16', 9000), v('energy', 'util', '2026-12-29', 20000)],
      [],
      new Map([['util', 30000]]),
      always,
    );
    expect(shared.map((x) => x.cents)).toEqual([-9000, -20000]);
    const none = variableUpcoming([v('gas', 'g', '2026-12-10', 5000)], [], new Map(), always);
    expect(none[0]?.cents).toBe(-5000);
  });
  it('a fixed bill in the same category also counts as sharing it', () => {
    const out = variableUpcoming(
      [v('water', 'util', '2026-12-16', 9000)],
      [
        {
          merchantNormalized: 'internet',
          status: 'active',
          categoryId: 'util',
          expectedAmountCents: 7000,
        },
      ],
      new Map([['util', 16000]]),
      always,
    );
    expect(out[0]?.cents).toBe(-9000);
  });
  it('leaves out a merchant that already has a live fixed series, and dates outside the window', () => {
    const out = variableUpcoming(
      [v('a', null, '2026-12-16', 1000), v('b', null, '2027-03-01', 1000)],
      [{ merchantNormalized: 'a', status: 'active', categoryId: null, expectedAmountCents: 1000 }],
      new Map(),
      (d) => d < '2027-01-01',
    );
    expect(out).toEqual([]);
  });
});
