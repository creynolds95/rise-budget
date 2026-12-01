import { z } from 'zod';
import { addPeriods } from '../budget';
import { amortize, levelPayment, monthlyInterest, paidSoFar, simulatePayoff } from '../debt';
import {
  monthlyIncomeFor,
  neededBalanceFor,
  projectBalance,
  requiredMonthlyContribution,
} from '../retirement';
import type { DebtPlan, RetirementPlan } from '../schemas';

/**
 * What the Debt, Mortgage and Retirement pages know and the Brief should too: rates, payments,
 * PITI, payoff dates, what has been paid, and whether retirement is on track. Pure: it takes the
 * owner's saved plans and the month-end balances, and returns whole-cent figures. Nothing here
 * names an account; loans are labelled by kind.
 */
const Period = z.string().regex(/^\d{4}-\d{2}$/);

export const ReportMortgage = z.object({
  aprMilliPct: z.int(),
  owedCents: z.int(),
  /** Principal and interest: what the schedule runs on. */
  principalInterestCents: z.int(),
  /** Taxes and insurance inside the payment. */
  escrowCents: z.int(),
  /** Principal + interest + escrow: what leaves the account each month. */
  pitiCents: z.int(),
  interestThisMonthCents: z.int(),
  principalThisMonthCents: z.int(),
  /** The saved payment could not beat the interest, so a full-term payment stood in. */
  estimated: z.boolean(),
  paymentsMade: z.int(),
  paymentsLeft: z.int().nullable(),
  /** An estimate: each past payment taken as the scheduled one, walked back from the balance. */
  principalPaidCents: z.int(),
  interestPaidCents: z.int(),
  interestRemainingCents: z.int(),
  payoffPeriod: Period.nullable(),
  basePayoffPeriod: Period.nullable(),
  monthsSooner: z.int().nullable(),
  interestSavedCents: z.int().nullable(),
  extraMonthlyCents: z.int(),
  homeValueCents: z.int().nullable(),
  equityCents: z.int().nullable(),
});
export type ReportMortgage = z.infer<typeof ReportMortgage>;

export const ReportStudent = z.object({
  loans: z.array(
    z.object({
      label: z.string(),
      aprMilliPct: z.int(),
      owedCents: z.int(),
      paymentCents: z.int(),
      interestThisMonthCents: z.int(),
      payoffPeriod: Period.nullable(),
    }),
  ),
  strategy: z.enum(['snowball', 'avalanche']),
  extraMonthlyCents: z.int(),
  debtFreePeriod: Period.nullable(),
  interestRemainingCents: z.int(),
});
export type ReportStudent = z.infer<typeof ReportStudent>;

export const ReportRetirement = z.object({
  currentAge: z.int(),
  goalAge: z.int(),
  yearsToGo: z.int(),
  balanceCents: z.int(),
  monthlyContributionCents: z.int(),
  /** In today's dollars, at the plan's real growth rate, with its one-time events. */
  projectedCents: z.int(),
  neededCents: z.int(),
  /** Projected against needed, in basis points (10,000 = exactly on target). */
  onTrackBp: z.int(),
  spendTargetCents: z.int(),
  /** What the projected balance supports each month at the plan's withdrawal rate. */
  supportedMonthlyCents: z.int(),
  /** Monthly contribution that would just reach the target; 0 when already there. */
  requiredMonthlyCents: z.int().nullable(),
  /** Social Security the plan counts on each month, after its haircut; 0 when none entered. */
  socialSecurityMonthlyCents: z.int(),
});
export type ReportRetirement = z.infer<typeof ReportRetirement>;

export const ReportPlans = z.object({
  mortgage: ReportMortgage.nullable().default(null),
  student: ReportStudent.nullable().default(null),
  retirement: ReportRetirement.nullable().default(null),
});
export type ReportPlans = z.infer<typeof ReportPlans>;

const monthsBetween = (from: string, to: string): number =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
  Number(to.slice(5, 7)) -
  Number(from.slice(5, 7));

export interface PlanInputs {
  debt: DebtPlan | null;
  retirement: RetirementPlan | null;
  /** The report month, "2026-11". Payoff months count from the next payment. */
  month: string;
  /** Month-end balance by account id; loans are negative, as stored. */
  balances: ReadonlyMap<string, number>;
}

function mortgageFacts(debt: DebtPlan, month: string, balances: PlanInputs['balances']) {
  const loan = debt.loans.find((l) => l.group === 'mortgage');
  const raw = loan ? balances.get(loan.accountId) : undefined;
  if (!loan || raw === undefined) return null;
  const owed = Math.max(0, -raw);
  const escrow = Math.min(loan.escrowCents, loan.paymentCents);
  const saved = loan.paymentCents - escrow;
  const interest = monthlyInterest(owed, loan.aprMilliPct);
  const estimated = owed > 0 && saved <= interest;
  const pi = estimated ? levelPayment(owed, loan.aprMilliPct, debt.mortgageTermMonths) : saved;
  const input = { balanceCents: owed, aprMilliPct: loan.aprMilliPct, paymentCents: pi };
  const base = amortize({ ...input, extraMonthlyCents: 0, lumps: [] });
  const plan = amortize({
    ...input,
    extraMonthlyCents: debt.mortgageExtraCents,
    lumps: debt.mortgageLumps.map((l) => ({
      month: Math.max(1, monthsBetween(month, l.period)),
      cents: l.cents,
    })),
  });
  const paymentsMade =
    base.payoffMonth === null ? 0 : Math.max(0, debt.mortgageTermMonths - base.payoffMonth);
  const paid =
    paymentsMade > 0
      ? paidSoFar(owed, loan.aprMilliPct, pi, paymentsMade)
      : { principalCents: 0, interestCents: 0 };
  const at = (n: number | null) => (n === null ? null : addPeriods(month, n));
  const sooner =
    base.payoffMonth !== null && plan.payoffMonth !== null
      ? base.payoffMonth - plan.payoffMonth
      : null;
  const raw2 = debt.homeValueAccountId ? balances.get(debt.homeValueAccountId) : undefined;
  const homeValue = raw2 === undefined ? null : Math.max(0, raw2);
  return ReportMortgage.parse({
    aprMilliPct: loan.aprMilliPct,
    owedCents: owed,
    principalInterestCents: pi,
    escrowCents: escrow,
    pitiCents: pi + escrow,
    interestThisMonthCents: interest,
    principalThisMonthCents: Math.max(0, pi - interest),
    estimated,
    paymentsMade,
    paymentsLeft: plan.payoffMonth,
    principalPaidCents: paid.principalCents,
    interestPaidCents: paid.interestCents,
    interestRemainingCents: plan.totalInterestCents,
    payoffPeriod: at(plan.payoffMonth),
    basePayoffPeriod: at(base.payoffMonth),
    monthsSooner: sooner !== null && sooner > 0 ? sooner : null,
    interestSavedCents:
      sooner !== null && sooner > 0 ? base.totalInterestCents - plan.totalInterestCents : null,
    extraMonthlyCents: debt.mortgageExtraCents,
    homeValueCents: homeValue,
    equityCents: homeValue === null ? null : homeValue - owed,
  });
}

function studentFacts(debt: DebtPlan, month: string, balances: PlanInputs['balances']) {
  const loans = debt.loans
    .filter((l) => l.group === 'student' && balances.has(l.accountId))
    .map((l) => ({ plan: l, owedCents: Math.max(0, -(balances.get(l.accountId) as number)) }));
  if (loans.length === 0) return null;
  const result = simulatePayoff(
    loans.map((l) => ({
      id: l.plan.accountId,
      balanceCents: l.owedCents,
      aprMilliPct: l.plan.aprMilliPct,
      paymentCents: l.plan.paymentCents,
    })),
    { extraCents: debt.extraCents, strategy: debt.strategy, rollForward: debt.rollForward },
  );
  const at = (n: number | null) => (n === null ? null : addPeriods(month, n));
  return ReportStudent.parse({
    loans: loans.map((l, i) => ({
      label: loans.length === 1 ? 'Student loan' : `Student loan ${i + 1}`,
      aprMilliPct: l.plan.aprMilliPct,
      owedCents: l.owedCents,
      paymentCents: l.plan.paymentCents,
      interestThisMonthCents: monthlyInterest(l.owedCents, l.plan.aprMilliPct),
      payoffPeriod: at(result.loans[i]?.payoffMonth ?? null),
    })),
    strategy: debt.strategy,
    extraMonthlyCents: debt.extraCents,
    debtFreePeriod: at(result.debtFreeMonth),
    interestRemainingCents: result.totalInterestCents,
  });
}

function retirementFacts(plan: RetirementPlan, balances: PlanInputs['balances']) {
  const accounts = plan.contributions.filter((c) => balances.has(c.accountId));
  if (accounts.length === 0) return null;
  const balance = accounts.reduce((n, c) => n + Math.max(0, balances.get(c.accountId) ?? 0), 0);
  const monthly = plan.contributions.reduce((n, c) => n + c.monthlyCents, 0);
  const years = Math.max(0, plan.goalAge - plan.currentAge);
  // One-time events land at the end of the year of that age (today's dollars).
  const lumps: number[] = [];
  for (const e of plan.lifeEvents) {
    const y = e.age - plan.currentAge;
    if (y >= 1 && y <= years) lumps[y - 1] = (lumps[y - 1] ?? 0) + e.cents;
  }
  const filled = Array.from({ length: years }, (_, i) => lumps[i] ?? 0);
  const projected = projectBalance(balance, monthly, years, plan.realGrowthBps, filled);
  const needed = neededBalanceFor(plan.spendTargetCents, plan.withdrawalBps);
  return ReportRetirement.parse({
    currentAge: plan.currentAge,
    goalAge: plan.goalAge,
    yearsToGo: years,
    balanceCents: balance,
    monthlyContributionCents: monthly,
    projectedCents: projected,
    neededCents: needed,
    onTrackBp: needed > 0 ? Math.round((projected * 10_000) / needed) : 10_000,
    spendTargetCents: plan.spendTargetCents,
    supportedMonthlyCents: monthlyIncomeFor(projected, plan.withdrawalBps),
    requiredMonthlyCents: requiredMonthlyContribution(
      balance,
      needed,
      years,
      plan.realGrowthBps,
      filled,
    ),
    socialSecurityMonthlyCents: Math.round((plan.ssBenefitCents * plan.ssHaircutPct) / 100),
  });
}

/** Null when the owner has set up none of the three pages, so nothing is added to the Brief. */
export function planFacts(input: PlanInputs): ReportPlans | null {
  const mortgage = input.debt ? mortgageFacts(input.debt, input.month, input.balances) : null;
  const student = input.debt ? studentFacts(input.debt, input.month, input.balances) : null;
  const retirement = input.retirement ? retirementFacts(input.retirement, input.balances) : null;
  return mortgage || student || retirement ? { mortgage, student, retirement } : null;
}
