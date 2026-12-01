import { describe, expect, it } from 'vitest';
import {
  YEAR_MIN_MONTHS,
  buildYear,
  buildYearPrompt,
  groundYear,
  parseYearNarrative,
  yearMovers,
  type YearData,
  type YearInput,
} from './year';

const usd = (c: number) => `$${(c / 100).toLocaleString('en-US')}`;
const month = (income: number, spent: number, setAside: number | null = 0) => ({
  incomeCents: income,
  spentCents: spent,
  setAsideCents: setAside,
});

function input(over: Partial<YearInput> = {}): YearInput {
  return {
    year: 2026,
    months: Array.from({ length: 12 }, (_, k) => month(500_000, 300_000 + k * 10_000, 100_000)),
    prevMonths: Array.from({ length: 12 }, () => ({ incomeCents: 480_000, spentCents: 310_000 })),
    categories: [],
    prevCategories: [],
    netWorthStartCents: 10_000_000,
    netWorthTrendCents: Array.from({ length: 12 }, (_, k) => 10_000_000 + (k + 1) * 100_000),
    loans: [],
    retirement: null,
    ...over,
  };
}

describe('buildYear', () => {
  it('hides the whole recap when fewer than six months have anything in them', () => {
    const months = Array.from({ length: 12 }, (_, k) =>
      k < YEAR_MIN_MONTHS - 1 ? month(500_000, 300_000) : month(0, 0, null),
    );
    expect(buildYear(input({ months }))).toBeNull();
  });

  it('totals the year and compares it with last year', () => {
    const y = buildYear(input());
    expect(y?.incomeCents).toBe(6_000_000);
    expect(y?.prevIncomeCents).toBe(5_760_000);
    expect(y?.prevSpentCents).toBe(3_720_000);
    expect(y?.rateBp).toBe(2_000);
  });

  it('drops the last-year comparison when last year is thin', () => {
    const prevMonths = Array.from({ length: 12 }, (_, k) => ({
      incomeCents: k < 3 ? 480_000 : 0,
      spentCents: 0,
    }));
    const y = buildYear(input({ prevMonths, categories: [{ name: 'Groceries', cents: 900_000 }] }));
    expect(y?.prevIncomeCents).toBeNull();
    expect(y?.movers).toEqual({ up: [], down: [] });
  });

  it('finds best and worst months, and skips months with no rate', () => {
    const months = input().months.map((m) => ({ ...m }));
    months[2] = month(500_000, 300_000, 25_000);
    months[10] = month(500_000, 300_000, 350_000);
    months[0] = month(500_000, 300_000, null);
    const y = buildYear(input({ months }));
    expect(y?.extremes.bestRate?.period).toBe('2026-11');
    expect(y?.extremes.worstRate?.period).toBe('2026-03');
    expect(y?.months[0]?.rateBp).toBeNull();
  });

  it('counts net worth months up and ignores unknown months', () => {
    const trend = input().netWorthTrendCents.map((v, k) => (k === 4 ? null : v));
    trend[5] = 10_200_000; // dips below the month before
    const y = buildYear(input({ netWorthTrendCents: trend }));
    expect(y?.netWorth?.ofMonths).toBe(11);
    expect(y?.netWorth?.upMonths).toBe(10);
    expect(y?.netWorth?.changeCents).toBe(1_200_000);
  });

  it('leaves net worth out without a starting balance or enough months', () => {
    expect(buildYear(input({ netWorthStartCents: null }))?.netWorth).toBeNull();
    const few = input().netWorthTrendCents.map((v, k) => (k < 3 ? v : null));
    expect(buildYear(input({ netWorthTrendCents: few }))?.netWorth).toBeNull();
  });

  it('keeps loans that moved and retirement only when something went in', () => {
    const y = buildYear(
      input({
        loans: [
          { label: 'Mortgage', paidCents: 980_000, owedCents: 20_000_000 },
          { label: 'Other loans', paidCents: 0, owedCents: 0 },
        ],
        retirement: { contributedCents: 0, estimated: false, balanceCents: 5 },
      }),
    );
    expect(y?.loans.map((l) => l.label)).toEqual(['Mortgage']);
    expect(y?.retirement).toBeNull();
  });
});

describe('yearMovers', () => {
  it('needs both the dollars and the percent', () => {
    const m = yearMovers(
      [
        { name: 'Groceries', cents: 1_000_000 },
        { name: 'Rent', cents: 1_200_000 },
        { name: 'Travel', cents: 190_000 },
        { name: 'Pets', cents: 40_000 },
        { name: 'Dining', cents: 400_000 },
      ],
      [
        { name: 'Groceries', cents: 800_000 },
        { name: 'Rent', cents: 1_190_000 },
        { name: 'Travel', cents: 150_000 },
        { name: 'Dining', cents: 520_000 },
      ],
    );
    expect(m.up.map((r) => [r.name, r.kind])).toEqual([['Groceries', 'up']]);
    expect(m.down.map((r) => [r.name, r.kind])).toEqual([['Dining', 'down']]);
  });

  it('marks a category that appeared or vanished', () => {
    const m = yearMovers(
      [{ name: 'Daycare', cents: 600_000 }],
      [{ name: 'Tuition', cents: 700_000 }],
    );
    expect(m.up[0]?.kind).toBe('new');
    expect(m.down[0]?.kind).toBe('gone');
  });
});

describe('year narrative', () => {
  const y = buildYear(
    input({ loans: [{ label: 'Mortgage', paidCents: 980_000, owedCents: 20_000_000 }] }),
  );
  const ctx = { profile: 'Two kids', priorities: 'Pay down the house', lifeNotes: [], goals: [] };

  it('gives the model months by name and money as formatted strings only', () => {
    const p = buildYearPrompt(y as YearData, ctx, usd);
    expect(p).toContain('"month":"March"');
    expect(p).toContain('"paidUsd":"$9,800"');
    expect(p).not.toContain('Cents');
    expect(p).not.toContain('"period"');
  });

  it('drops a sentence that states a number the model was not given', () => {
    const p = buildYearPrompt(y as YearData, ctx, usd);
    const g = groundYear(
      {
        summary: 'You paid down $9,800 of the mortgage. You also saved $123,456 somewhere.',
        netWorth: '',
        months: '',
        movers: '',
        loansRetirement: '',
        goals: '',
      },
      p,
    );
    expect(g.narrative.summary).toBe('You paid down $9,800 of the mortgage.');
    expect(g.dropped).toBe(1);
  });

  it('parses and trims, and rejects a shape that does not fit', () => {
    expect(parseYearNarrative('{"summary":"x"}')).toBeNull();
    const r = parseYearNarrative(
      JSON.stringify({
        summary: 'a'.repeat(900),
        netWorth: '',
        months: '',
        movers: '',
        loansRetirement: '',
        goals: '',
      }),
    );
    expect(r?.summary.length).toBe(640);
  });
});
