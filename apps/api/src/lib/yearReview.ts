import { addPeriods, periodEnd } from '@rise/shared/budget';
import { balanceAt } from '@rise/shared/networth';
import {
  YEAR_JSON_SCHEMA,
  YEAR_SYSTEM,
  buildYear,
  buildYearPrompt,
  classifyCategory,
  formatUsd,
  groundYear,
  parseYearNarrative,
  type ReportData,
  type YearData,
  type YearNarrative,
  REPORT_MODEL,
} from '@rise/shared/report';
import {
  incomeByPeriod,
  investmentInflow,
  listAccountsForNetWorth,
  listAggregates,
  listCategoriesWithArchived,
  listGroupsWithArchived,
  listSnapshots,
  type UserId,
} from '../db';
import type { ReportOptions } from './monthlyReport';

/**
 * The Year in Review's figures (SPEC §12.6). Reads the same tables as the monthly brief over a
 * wider range: two years of period aggregates and income, one year of balance snapshots, and the
 * twelve monthly retirement inflows. Nothing here writes; failure to read anything returns null
 * and the December brief simply has no year section.
 */
export async function computeYearData(
  userId: UserId,
  db: D1Database,
  year: number,
  opts: ReportOptions,
): Promise<YearData | null> {
  const months = Array.from({ length: 12 }, (_, k) => `${year}-${String(k + 1).padStart(2, '0')}`);
  const prevMonths = months.map((m) => addPeriods(m, -12));
  const monthStart = (m: string) => periodEnd(addPeriods(m, -1));
  const yearStart = monthStart(months[0] as string);
  const yearEnd = periodEnd(months[11] as string);

  const [aggs, cats, groups, income, accts, snaps, inflows] = await Promise.all([
    listAggregates(userId, db, prevMonths[0] as string, months[11] as string),
    listCategoriesWithArchived(userId, db),
    listGroupsWithArchived(userId, db),
    incomeByPeriod(userId, db, prevMonths[0] as string, months[11] as string),
    listAccountsForNetWorth(userId, db),
    listSnapshots(userId, db, { from: yearStart, to: yearEnd }),
    Promise.all(months.map((m) => investmentInflow(userId, db, monthStart(m), periodEnd(m)))),
  ]);

  // Spending as the budget defines it: expense groups only, money set aside left out, debt
  // payments kept (the same filter the monthly brief uses).
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const catById = new Map(cats.map((c) => [c.id, c]));
  const spentBy = new Map<string, number>();
  const nameTotals = new Map<string, Map<string, number>>();
  for (const a of aggs) {
    const c = catById.get(a.categoryId);
    const g = c && groupById.get(c.groupId);
    if (!c || !g || g.kind !== 'expense') continue;
    if (!['spending', 'debt'].includes(classifyCategory(c.name))) continue;
    spentBy.set(a.periodId, (spentBy.get(a.periodId) ?? 0) + a.spentCents);
    const yr = a.periodId.slice(0, 4);
    const names = nameTotals.get(yr) ?? new Map<string, number>();
    names.set(c.name, (names.get(c.name) ?? 0) + a.spentCents);
    nameTotals.set(yr, names);
  }
  const incomeOf = (m: string) => income.find((i) => i.periodId === m)?.cents ?? 0;
  const namesFor = (y: number) =>
    [...(nameTotals.get(String(y))?.entries() ?? [])].map(([name, cents]) => ({ name, cents }));

  // Balances: month-end net worth over the accounts known on the first day, so an account
  // appearing mid-year is not a gain; set-aside per month over accounts known at both ends.
  const byAccount = new Map<string, { asOf: string; balanceCents: number }[]>();
  for (const s of snaps) {
    const list = byAccount.get(s.account_id) ?? [];
    list.push({ asOf: s.as_of, balanceCents: s.balance_cents });
    byAccount.set(s.account_id, list);
  }
  const live = accts.filter((a) => a.includeInNetWorth && !a.archivedAt);
  const at = (id: string, day: string) => balanceAt(byAccount.get(id) ?? [], day)?.balanceCents;
  const savingsIds = new Set(opts.savingsAccountIds ?? []);
  const retireIds = new Set((opts.retirement ?? []).map((r) => r.accountId));
  const loanGroup = new Map((opts.loanGroups ?? []).map((l) => [l.accountId, l.group]));
  const plannedRetire = (opts.retirement ?? []).reduce((n, r) => n + r.monthlyCents, 0);

  const startAccts = live.filter((a) => at(a.id, yearStart) !== undefined);
  const netWorthStart =
    startAccts.length === 0
      ? null
      : startAccts.reduce((n, a) => n + (at(a.id, yearStart) as number), 0);
  const netWorthTrend = months.map((m) =>
    startAccts.length === 0
      ? null
      : startAccts.reduce((n, a) => n + (at(a.id, periodEnd(m)) ?? 0), 0),
  );

  let retirementContributed = 0;
  let retirementEstimated = false;
  const monthRows = months.map((m, i) => {
    const s = monthStart(m);
    const e = periodEnd(m);
    const known = live.flatMap((a) => {
      const start = at(a.id, s);
      const end = at(a.id, e);
      return start !== undefined && end !== undefined ? [{ a, delta: end - start }] : [];
    });
    const infl = inflows[i] as (typeof inflows)[number];
    const retire = infl.tracked ? infl.cents : plannedRetire;
    retirementContributed += retire;
    if (!infl.tracked && plannedRetire > 0) retirementEstimated = true;
    const savings = known.filter((k) => savingsIds.has(k.a.id)).reduce((n, k) => n + k.delta, 0);
    const loans = known.filter((k) => k.a.kind === 'loan').reduce((n, k) => n + k.delta, 0);
    return {
      incomeCents: incomeOf(m),
      spentCents: spentBy.get(m) ?? 0,
      setAsideCents: known.length === 0 ? null : savings + loans + retire,
    };
  });

  const loanRows = new Map<string, { paidCents: number; owedCents: number }>();
  for (const a of live.filter((x) => x.kind === 'loan')) {
    const start = at(a.id, yearStart);
    const end = at(a.id, yearEnd);
    if (start === undefined || end === undefined) continue;
    const g = loanGroup.get(a.id);
    const label = g === 'student' ? 'Student loans' : g === 'mortgage' ? 'Mortgage' : 'Other loans';
    const r = loanRows.get(label) ?? { paidCents: 0, owedCents: 0 };
    loanRows.set(label, { paidCents: r.paidCents + (end - start), owedCents: r.owedCents - end });
  }
  const retireBalance = live
    .filter((a) => retireIds.has(a.id))
    .reduce((n, a) => n + (at(a.id, yearEnd) ?? 0), 0);

  return buildYear({
    year,
    months: monthRows,
    prevMonths: prevMonths.map((m) => ({
      incomeCents: incomeOf(m),
      spentCents: spentBy.get(m) ?? 0,
    })),
    categories: namesFor(year),
    prevCategories: namesFor(year - 1),
    netWorthStartCents: netWorthStart,
    netWorthTrendCents: netWorthTrend,
    loans: [...loanRows].map(([label, r]) => ({ label, ...r })),
    retirement:
      retireIds.size > 0 || retirementContributed > 0
        ? {
            contributedCents: retirementContributed,
            estimated: retirementEstimated,
            balanceCents: retireBalance,
          }
        : null,
  });
}

/** One Messages API call for the year's lines; null on any failure. */
async function askYear(
  apiKey: string,
  prompt: string,
  fetcher: typeof fetch,
): Promise<{ narrative: YearNarrative; inputTokens: number; outputTokens: number } | null> {
  try {
    const res = await fetcher('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: REPORT_MODEL,
        max_tokens: 16_000,
        system: YEAR_SYSTEM,
        messages: [{ role: 'user', content: prompt }],
        output_config: {
          effort: 'medium',
          format: { type: 'json_schema', schema: YEAR_JSON_SCHEMA },
        },
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      stop_reason?: string;
      content?: { type: string; text?: string }[];
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    if (body.stop_reason === 'refusal' || body.stop_reason === 'max_tokens') return null;
    const text = body.content?.find((b) => b.type === 'text')?.text;
    const narrative = text ? parseYearNarrative(text) : null;
    if (!narrative) return null;
    return {
      narrative,
      inputTokens: body.usage?.input_tokens ?? 0,
      outputTokens: body.usage?.output_tokens ?? 0,
    };
  } catch {
    return null;
  }
}

/**
 * The year's written lines. Same rule as the monthly note: a sentence with a number that was
 * not in the input is dropped, and one second try keeps the cleaner of the two.
 */
export async function generateYearNarrative(
  apiKey: string,
  year: YearData,
  data: Pick<ReportData, 'profile' | 'priorities' | 'lifeNotes' | 'goals'>,
  fetcher: typeof fetch = fetch,
): Promise<{ narrative: YearNarrative; inputTokens: number; outputTokens: number } | null> {
  const prompt = buildYearPrompt(year, data, formatUsd);
  let best: {
    narrative: YearNarrative;
    inputTokens: number;
    outputTokens: number;
    dropped: number;
  } | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await askYear(apiKey, prompt, fetcher);
    if (!r) break;
    const g = groundYear(r.narrative, prompt);
    if (!best || g.dropped < best.dropped)
      best = { ...r, narrative: g.narrative, dropped: g.dropped };
    if (g.dropped === 0) break;
  }
  return (
    best && {
      narrative: best.narrative,
      inputTokens: best.inputTokens,
      outputTokens: best.outputTokens,
    }
  );
}
