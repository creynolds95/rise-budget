import { describe, expect, it } from 'vitest';
import { DebtPlan, RetirementPlan } from '../schemas';
import { benchmarkGroupOf } from './benchmarks';
import { buildReportPrompt, ReportData } from './index';
import { planFacts } from './plans';

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

const mortgageLoan = {
  accountId: 'home',
  aprMilliPct: 6_000,
  paymentCents: 250_000,
  escrowCents: 30_000,
  dueDay: 1,
  group: 'mortgage' as const,
  appliedThrough: '2026-10',
};
const studentLoan = (id: string, apr: number, payment: number) => ({
  accountId: id,
  aprMilliPct: apr,
  paymentCents: payment,
  dueDay: 5,
  group: 'student' as const,
  appliedThrough: '2026-10',
});
const debt = DebtPlan.parse({
  loans: [mortgageLoan, studentLoan('s1', 5_000, 30_000), studentLoan('s2', 7_000, 20_000)],
  mortgageExtraCents: 10_000,
  homeValueAccountId: 'value',
});
const retirement = RetirementPlan.parse({
  currentAge: 30,
  goalAge: 65,
  spendTargetCents: 400_000,
  contributions: [{ accountId: 'k', monthlyCents: 100_000 }],
});
const balances = new Map<string, number>([
  ['home', -30_000_000],
  ['s1', -1_000_000],
  ['s2', -500_000],
  ['value', 40_000_000],
  ['k', 5_000_000],
]);

describe('planFacts', () => {
  const p = planFacts({ debt, retirement, month: '2026-11', balances });

  it('is null when nothing is set up or no balance is known', () => {
    expect(planFacts({ debt: null, retirement: null, month: '2026-11', balances })).toBeNull();
    expect(planFacts({ debt, retirement, month: '2026-11', balances: new Map() })).toBeNull();
  });

  it('splits the mortgage payment into principal, interest and escrow (PITI)', () => {
    const m = p?.mortgage;
    expect(m?.pitiCents).toBe(250_000);
    expect(m?.escrowCents).toBe(30_000);
    expect(m?.principalInterestCents).toBe(220_000);
    // 6% on $300,000 is $1,500 a month in interest; the rest of P&I is principal.
    expect(m?.interestThisMonthCents).toBe(150_000);
    expect(m?.principalThisMonthCents).toBe(70_000);
    expect(m?.estimated).toBe(false);
  });

  it('stands in a full-term payment when the saved one cannot beat the interest', () => {
    const low = planFacts({
      debt: DebtPlan.parse({
        loans: [{ ...mortgageLoan, paymentCents: 200_000, escrowCents: 50_000 }],
      }),
      retirement: null,
      month: '2026-11',
      balances,
    });
    expect(low?.mortgage?.estimated).toBe(true);
    expect(low?.mortgage?.principalInterestCents).toBe(179_865);
  });

  it('finds equity from the home value account', () => {
    expect(p?.mortgage?.homeValueCents).toBe(40_000_000);
    expect(p?.mortgage?.equityCents).toBe(10_000_000);
  });

  it('dates the payoff and shows what extra payments save', () => {
    const m = p?.mortgage;
    expect(m?.monthsSooner).toBeGreaterThan(0);
    expect(m?.interestSavedCents).toBeGreaterThan(0);
    expect((m?.payoffPeriod ?? '') < (m?.basePayoffPeriod ?? '')).toBe(true);
    expect(m?.extraMonthlyCents).toBe(10_000);
  });

  it('plans student loans together, labelled by kind and never by account', () => {
    const s = p?.student;
    expect(s?.loans.map((l) => l.label)).toEqual(['Student loan 1', 'Student loan 2']);
    expect(s?.loans[0]?.interestThisMonthCents).toBe(4_167);
    expect(s?.debtFreePeriod).toMatch(/^\d{4}-\d{2}$/);
    expect(JSON.stringify(p)).not.toMatch(/"s1"|"s2"|"home"/);
  });

  it('checks retirement against the target in today’s dollars', () => {
    const r = p?.retirement;
    expect(r?.yearsToGo).toBe(35);
    expect(r?.balanceCents).toBe(5_000_000);
    expect(r?.monthlyContributionCents).toBe(100_000);
    // $4,000 a month at a 3.5% draw needs $1,371,428.57.
    expect(r?.neededCents).toBe(137_142_857);
    expect(r?.onTrackBp).toBeGreaterThan(0);
    expect(r?.requiredMonthlyCents).not.toBeNull();
  });

  it('counts a one-time life event and a Social Security haircut', () => {
    const base = planFacts({ debt: null, retirement, month: '2026-11', balances })?.retirement;
    const withEvent = planFacts({
      debt: null,
      retirement: RetirementPlan.parse({
        ...retirement,
        lifeEvents: [{ label: 'Gift', age: 40, cents: 5_000_000 }],
        ssBenefitCents: 200_000,
        ssHaircutPct: 75,
      }),
      month: '2026-11',
      balances,
    })?.retirement;
    expect(withEvent?.projectedCents).toBeGreaterThan(base?.projectedCents ?? 0);
    expect(withEvent?.socialSecurityMonthlyCents).toBe(150_000);
  });
});

describe('the plans in the prompt', () => {
  const plans = planFacts({ debt, retirement, month: '2026-11', balances });
  const data = ReportData.parse({
    month: '2026-11',
    partial: false,
    prevMonth: '2026-10',
    prevSparse: false,
    cash: {
      incomeCents: 1,
      spentCents: 1,
      netCents: 0,
      prevIncomeCents: 0,
      prevSpentCents: 0,
      status: 'even',
    },
    split: { spendingCents: 1, debtPaymentCents: 0, savingsCents: 0, retirementCents: 0 },
    categories: [],
    movers: { up: [], down: [] },
    benchmarks: { year: 2024, rows: [] },
    netWorth: {
      startCents: 0,
      endCents: 0,
      changeCents: 0,
      bridge: {
        contributionsCents: 0,
        marketCents: 0,
        debtPaydownCents: 0,
        savingsCents: 0,
        cashCents: 0,
        otherCents: 0,
      },
      trendCents: [],
      contributionsTracked: false,
      sp500Bp: null,
      bondsBp: null,
      investmentGrowthBp: null,
    },
    goals: [],
    whatsNew: [],
    plans,
  });

  it('reach the model as formatted strings with month names, not ids or raw rates', () => {
    const prompt = buildReportPrompt(data, usd);
    expect(prompt).toContain('"pitiUsd":"$2500.00"');
    expect(prompt).toContain('"interestRate":"6%"');
    expect(prompt).toContain('"interestRate":"5%"');
    expect(prompt).toContain('"onTrackOfTarget"');
    expect(prompt).not.toContain('aprMilliPct');
    expect(prompt).not.toMatch(/"payoffPeriod":"\d{4}-\d{2}"/);
  });

  it('adds nothing when there are no plans', () => {
    expect(buildReportPrompt({ ...data, plans: null }, usd)).toContain('"plans":null');
  });
});

describe('housing matches the survey’s definition', () => {
  it('counts home supplies as housing', () => {
    expect(benchmarkGroupOf('Home Supplies')).toBe('housing');
    expect(benchmarkGroupOf('Mortgage')).toBe('housing');
  });
});
