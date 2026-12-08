import { describe, expect, it } from 'vitest';
import {
  BENCHMARKS,
  REPORT_JSON_SCHEMA,
  benchmarkGroupOf,
  bridgeNetWorth,
  buildBenchmarks,
  buildCategories,
  buildReportPrompt,
  cashStatus,
  changelogFor,
  fallbackHeadlines,
  firstSentence,
  formatUsd,
  groundNarrative,
  growthBp,
  isPrevSparse,
  monthReturnBp,
  parseNarrative,
  blankNarrative,
  calendarFacts,
  isBriefNarrative,
  topMovers,
  type ReportData,
  clipText,
  figuresDrift,
} from './index';

// Every figure below is invented.
const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

describe('cashStatus', () => {
  it('calls within a dollar even', () => {
    expect(cashStatus(99)).toBe('even');
    expect(cashStatus(-99)).toBe('even');
    expect(cashStatus(100)).toBe('surplus');
    expect(cashStatus(-100)).toBe('deficit');
  });
});

describe('buildCategories', () => {
  it('joins months by name, sorts by size and folds the tail', () => {
    const cur = [
      { name: 'Groceries', cents: 50_000 },
      { name: 'Childcare', cents: 90_000 },
      { name: 'Water', cents: 7_000 },
    ];
    const prev = [
      { name: 'Groceries', cents: 40_000 },
      { name: 'Childcare', cents: 120_000 },
      { name: 'Gym', cents: 3_000 },
    ];
    const rows = buildCategories(cur, prev, null, 2);
    expect(rows.map((r) => r.name)).toEqual(['Childcare', 'Groceries', 'Everything else']);
    expect(rows[0]).toMatchObject({ deltaCents: -30_000, lastYearCents: null });
    expect(rows[2]).toMatchObject({ cents: 7_000, prevCents: 3_000, deltaCents: 4_000 });
  });
  it('carries last year by name, zero when absent', () => {
    const rows = buildCategories(
      [{ name: 'Gifts', cents: 30_000 }],
      [],
      [{ name: 'Gifts', cents: 20_000 }],
    );
    expect(rows[0]?.lastYearCents).toBe(20_000);
    expect(buildCategories([{ name: 'New', cents: 1 }], [], [])[0]?.lastYearCents).toBe(0);
  });
  it('folds last year into the tail row too', () => {
    const rows = buildCategories(
      [
        { name: 'A', cents: 3 },
        { name: 'B', cents: 2 },
      ],
      [],
      [{ name: 'B', cents: 7 }],
      1,
    );
    expect(rows[1]).toMatchObject({ name: 'Everything else', lastYearCents: 7 });
  });
});

describe('topMovers', () => {
  it('ignores swings under the floor and the folded row', () => {
    const rows = buildCategories(
      [
        { name: 'A', cents: 100_000 },
        { name: 'B', cents: 10_000 },
        { name: 'C', cents: 5_000 },
      ],
      [
        { name: 'A', cents: 50_000 },
        { name: 'B', cents: 30_000 },
        { name: 'C', cents: 4_000 },
      ],
      null,
    );
    const m = topMovers(rows);
    expect(m.up.map((r) => r.name)).toEqual(['A']);
    expect(m.down.map((r) => r.name)).toEqual(['B']);
  });
  it('needs the dollars AND the percent, fixed lines included', () => {
    const rows = buildCategories(
      [
        { name: 'Mortgage', cents: 210_000 },
        { name: 'Cable', cents: 9_000 },
        { name: 'Power', cents: 30_000 },
        { name: 'Gym', cents: 0 },
        { name: 'Pets', cents: 8_000 },
      ],
      [
        { name: 'Mortgage', cents: 200_000 },
        { name: 'Cable', cents: 6_000 },
        { name: 'Power', cents: 12_000 },
        { name: 'Gym', cents: 6_000 },
      ],
      null,
      50,
    );
    const m = topMovers(rows);
    expect(m.up.map((r) => r.name)).toEqual(['Power', 'Pets']);
    expect(m.down.map((r) => r.name)).toEqual(['Gym']);
  });
});

describe('benchmarks', () => {
  it('maps category names to BLS groups and leaves others out', () => {
    expect(benchmarkGroupOf('Groceries')).toBe('food-home');
    expect(benchmarkGroupOf('Restaurants & Bars')).toBe('food-away');
    expect(benchmarkGroupOf('Mortgage')).toBe('housing');
    expect(benchmarkGroupOf('Auto Insurance')).toBe('transportation');
    expect(benchmarkGroupOf('Student Loans')).toBeNull();
    expect(benchmarkGroupOf('Childcare')).toBeNull();
  });
  it('shares are of everything spent, in integer basis points', () => {
    const rows = buildBenchmarks(
      [
        { name: 'Mortgage', cents: 200_000 },
        { name: 'Childcare', cents: 100_000 },
      ],
      400_000,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ label: 'Housing', youShareBp: 5_000 });
    expect(rows[0]?.avgShareBp).toBe(Math.round((26_266 / 78_535) * 10_000));
    expect(Number.isInteger(rows[0]?.avgCents)).toBe(true);
  });
  it('has no rows for an empty month', () => {
    expect(buildBenchmarks([], 0)).toEqual([]);
    expect(buildBenchmarks([{ name: 'Mortgage', cents: 100 }], 0)[0]?.youShareBp).toBe(0);
    expect(BENCHMARKS.all.totalMonthlyCents).toBeGreaterThan(0);
  });
});

describe('bridgeNetWorth', () => {
  it('always adds up to the change', () => {
    const { changeCents, bridge } = bridgeNetWorth({
      startCents: 5_000_000,
      endCents: 5_300_000,
      investStartCents: 2_000_000,
      investEndCents: 2_200_000,
      investContributionCents: 60_000,
      loanStartCents: -9_000_000,
      loanEndCents: -8_950_000,
      savingsStartCents: 300_000,
      savingsEndCents: 330_000,
      otherStartCents: 20_000_000,
      otherEndCents: 20_010_000,
    });
    expect(bridge).toEqual({
      contributionsCents: 60_000,
      marketCents: 140_000,
      debtPaydownCents: 50_000,
      savingsCents: 30_000,
      cashCents: 10_000,
      otherCents: 10_000,
    });
    expect(Object.values(bridge).reduce((a, b) => a + b, 0)).toBe(changeCents);
  });
});

describe('monthReturnBp', () => {
  const pts = [
    { date: '2026-09-30', level: 100_000 },
    { date: '2026-10-15', level: 104_000 },
    { date: '2026-10-31', level: 102_000 },
    { date: '2026-11-03', level: 110_000 },
  ];
  it('uses the last close before the month against the last close in it', () => {
    expect(monthReturnBp(pts, '2026-10')).toBe(200);
  });
  it('is null when an end is missing', () => {
    expect(monthReturnBp(pts, '2026-08')).toBeNull();
    expect(monthReturnBp(pts.slice(1), '2026-10')).toBeNull();
  });
  it('growthBp needs a positive base', () => {
    expect(growthBp(0, 5)).toBeNull();
    expect(growthBp(1_000, 25)).toBe(250);
  });
});

describe('isPrevSparse', () => {
  it('flags a month under three quarters of this one', () => {
    expect(isPrevSparse(82, 135)).toBe(true);
    expect(isPrevSparse(101, 135)).toBe(true);
    expect(isPrevSparse(102, 135)).toBe(false);
    expect(isPrevSparse(0, 0)).toBe(false);
  });
});

describe('formatUsd', () => {
  it('groups thousands and shows cents only when present', () => {
    expect(formatUsd(138_800)).toBe('$1,388');
    expect(formatUsd(1_234_567)).toBe('$12,345.67');
    expect(formatUsd(-5)).toBe('-$0.05');
    expect(formatUsd(0)).toBe('$0');
  });
});

describe('narrative', () => {
  const ok = {
    summary: 'a',
    chips: [{ text: 'x', tone: 'good' }],
    seasonal: '',
    movers: 'm',
    budget: '',
    yoy: '',
    benchmarks: 'b',
    netWorth: 'n',
    savings: '',
    goals: 'g',
    whatsNew: 'k',
    lookAhead: '',
    flags: [],
    followUp: '',
    peerGroup: '',
    lifeNote: '',
  };
  it('accepts a valid object and trims long strings', () => {
    expect(parseNarrative(JSON.stringify(ok))).toEqual({ ...blankNarrative(), ...ok });
    const long = parseNarrative(
      JSON.stringify({
        ...ok,
        movers: 'x'.repeat(900),
        summary: 's'.repeat(900),
        chips: [{ text: 't'.repeat(90), tone: 'note' }],
      }),
    );
    expect(long?.movers).toHaveLength(420);
    expect(long?.summary).toHaveLength(640);
    expect(long?.chips[0]?.text).toHaveLength(48);
  });
  it('rejects junk', () => {
    expect(parseNarrative('nope')).toBeNull();
    expect(parseNarrative(JSON.stringify({ ...ok, summary: '' }))).not.toBeNull();
    expect(parseNarrative(JSON.stringify({ ...ok, lifeNote: undefined }))).toBeNull();
    expect(
      parseNarrative(JSON.stringify({ ...ok, chips: [{ text: 'x', tone: 'bad' }] })),
    ).toBeNull();
    expect(parseNarrative('null')).toBeNull();
    expect(parseNarrative(JSON.stringify({ ...ok, chips: ['x'] }))).toBeNull();
  });
});

const data: ReportData = {
  savingsDraws: [],
  month: '2026-10',
  partial: false,
  prevMonth: '2026-09',
  prevSparse: true,
  cash: {
    incomeCents: 600_000,
    spentCents: 500_000,
    netCents: 100_000,
    prevIncomeCents: 0,
    prevSpentCents: 0,
    status: 'surplus',
  },
  categories: buildCategories(
    [{ name: 'Groceries', cents: 50_000 }],
    [{ name: 'Groceries', cents: 40_000 }],
    null,
  ),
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
  homeValue: null,
  goals: [],
  whatsNew: [],
  split: { spendingCents: 500_000, debtPaymentCents: 0, savingsCents: 0, retirementCents: 0 },
  budget: null,
  savings: null,
  progress: null,
  yoy: [],
  weather: null,
  gas: null,
  outside: null,
  lifeNotes: [],
  plans: null,
  profile: '',
  priorities: '',
  lastMonthSaid: '',
  lastMonthFlags: [],
  sources: [],
  drift: null,
};

describe('prompt and fallback', () => {
  const firstCategory = data.categories[0] as ReportData['categories'][number];
  it('pre-formats every cents field so the model quotes, not computes', () => {
    const p = buildReportPrompt(data, usd);
    expect(p).toContain('"leftAfterSpendingUsd":"$1000.00"');
    expect(p).toContain('"deltaUsd":"$100.00"');
    expect(p).toContain('"prevSparse":true');
  });
  it('gives the model formatted strings only, including plain cents fields', () => {
    const p = buildReportPrompt(data, usd);
    expect(p).toContain('"usd":"$500.00"');
    expect(p).not.toMatch(/Cents"|"cents"|Bp"/);
  });
  it('tells the model what an assigned savings withdrawal paid for', () => {
    const p = buildReportPrompt(
      {
        ...data,
        savingsDraws: [{ category: 'Home Maintenance', amountCents: 140_000, date: '2026-10-12' }],
      },
      usd,
    );
    expect(p).toContain(
      '"savingsDraws":[{"category":"Home Maintenance","amountUsd":"$1400.00","date":"October 12, 2026"}]',
    );
    expect(buildReportPrompt(data, usd)).toContain('"savingsDraws":[]');
  });
  it('gives weather and gas as comparisons to attach to the category they explain', () => {
    const temps = (hi: number, lo: number) => ({
      avgHighF: hi,
      avgLowF: lo,
      maxF: hi + 9,
      minF: lo - 9,
      days: 30,
    });
    const p = buildReportPrompt(
      {
        ...data,
        weather: { month: temps(52, 33), prev: temps(60, 41), lastYear: temps(60, 40) },
        gas: { region: 'Gulf Coast', monthCents: 301, prevCents: 289, lastYearCents: 330 },
      },
      usd,
    );
    expect(p).toContain('"highsVsLastYear":"8°F colder"');
    expect(p).toContain('"vsLastMonth":"$0.12 a gallon higher"');
    expect(p).toContain('"vsLastYear":"$0.29 a gallon lower"');
  });
  describe('outside data', () => {
    const outside = {
      savingsRate: { asOf: '2026-10-01', bp: 410, prevBp: 380, yearAgoBp: 460 },
      mortgage30: { asOf: '2026-11-26', bp: 623, prevBp: 630, yearAgoBp: 680 },
      prices: [{ label: 'Groceries (food at home)', asOf: '2026-10-01', yoyBp: 310, momBp: -20 }],
      regionalPrices: [],
      homePrices: null,
      peers: [
        {
          name: 'Married couple with children, oldest child 6 to 17',
          kind: 'household' as const,
          year: 2024,
          totalCents: 920_000,
          housingCents: 300_000,
          groceriesCents: 80_000,
          diningOutCents: 50_000,
          transportationCents: 170_000,
        },
      ],
      area: {
        year: 2024,
        medianHouseholdIncomeCents: 8_500_000,
        medianFamilyIncomeCents: null,
        kidsShareBp: 2_800,
        medianHomeValueCents: null,
        medianRentCents: null,
      },
    };
    it('labels every figure with an as-of and names the latest available month', () => {
      const savings = {
        savingsCents: 0,
        debtPrincipalCents: 70_400,
        retirementCents: 74_000,
        retirementEstimated: false,
        totalCents: 144_400,
        rateBp: 1390,
        avgRateBp: 760,
        basis: 'balances' as const,
      };
      const p = buildReportPrompt({ ...data, savings, outside }, usd);
      expect(p).toContain('"latestAvailable":"October 2026"');
      expect(p).toContain('"asOf":"week of November 26, 2026"');
      expect(p).toContain('"vsYearAgo":"up 3.1%"');
      expect(p).toContain('"vsPreviousReading":"down 0.2%"');
      expect(p).toContain('"medianHouseholdIncome":"$85000.00"');
      expect(p).toContain('"householdsWithChildrenPct":"28%"');
      // The live saving rate replaces the static one, with its own date.
      expect(p).toContain('"usAveragePct":"4.1%"');
      expect(p).toContain('"usAverageAsOf":"October 2026"');
      // No series ids or raw basis points in what the model sees.
      expect(p).not.toMatch(/CUUR|PSAVERT|STHPI|Bp"/);
    });
    it('shows the peer groups with formatted figures, and keeps only a name it was shown', () => {
      const p = buildReportPrompt({ ...data, outside }, usd);
      expect(p).toContain('"name":"Married couple with children, oldest child 6 to 17"');
      expect(p).toContain('"housing":"$3000.00"');
      expect(p).not.toMatch(/CXU|LB0606/);
      const base = {
        ...blankNarrative(),
        summary: 'Fine.',
        chips: [],
        seasonal: '',
        movers: '',
        budget: '',
        yoy: '',
        benchmarks: '',
        netWorth: '',
        savings: '',
        goals: '',
        whatsNew: '',
        lookAhead: '',
        flags: [],
        followUp: '',
        lifeNote: '',
      };
      const named = (peerGroup: string) =>
        groundNarrative({ ...base, peerGroup }, p).narrative.peerGroup;
      expect(named('Married couple with children, oldest child 6 to 17')).toBe(
        'Married couple with children, oldest child 6 to 17',
      );
      expect(named('Retired couples')).toBe('');
    });
    it('has no outside block without data', () => {
      const p = buildReportPrompt(data, usd);
      expect(p).toContain('"outside":null');
      expect(p).not.toContain('latestAvailable');
    });
    it('drops a sentence quoting a number the outside block did not hold', () => {
      const input = buildReportPrompt({ ...data, outside }, usd);
      const empty = parseNarrative(
        JSON.stringify({
          summary: 'Grocery prices are up 3.1% on a year ago. Rents are up 9.4% locally.',
          chips: [],
          seasonal: '',
          movers: '',
          budget: '',
          yoy: '',
          benchmarks: '',
          netWorth: '',
          savings: '',
          goals: '',
          whatsNew: '',
          lookAhead: '',
          flags: [],
          followUp: '',
          peerGroup: '',
          lifeNote: '',
        }),
      );
      expect(empty).not.toBeNull();
      const g = groundNarrative(empty as NonNullable<typeof empty>, input);
      expect(g.dropped).toBe(1);
      expect(g.narrative.summary).toBe('Grocery prices are up 3.1% on a year ago.');
    });
  });
  it('gives the savings rate its goal, the US average and the household picture', () => {
    const p = buildReportPrompt(
      {
        ...data,
        savings: {
          savingsCents: 0,
          debtPrincipalCents: 70_400,
          retirementCents: 74_000,
          retirementEstimated: false,
          totalCents: 144_400,
          rateBp: 1390,
          avgRateBp: 760,
          basis: 'balances',
        },
      },
      usd,
    );
    expect(p).toContain('"goalPct":"15%"');
    expect(p).toContain('"usAveragePct":"3.8%"');
    expect(p).toContain('"usAverageAsOf":"September 2026"');
    expect(p).toContain('"household":{"has":[]');
    expect(p).toContain('"shareOfIncome"');
    expect(p).not.toMatch(/Bp"/);
  });
  it('carries only category names and aggregates', () => {
    expect(buildReportPrompt(data, usd)).not.toMatch(/merchant|account|email/i);
  });
  it('falls back to deterministic bullets', () => {
    expect(fallbackHeadlines(data, usd)[0]).toBe('$6000.00 in, $5000.00 spent.');
    expect(
      fallbackHeadlines(
        {
          ...data,
          savings: {
            savingsCents: 0,
            debtPrincipalCents: 0,
            retirementCents: 0,
            retirementEstimated: false,
            totalCents: 0,
            rateBp: 1_840,
            avgRateBp: null,
            basis: 'balances',
          },
        },
        usd,
      )[1],
    ).toBe('Savings rate 18.4% of income.');
    const d: ReportData = {
      ...data,
      cash: { ...data.cash, status: 'deficit', netCents: -500 },
      movers: { up: [], down: [{ ...firstCategory, deltaCents: -9_000 }] },
      netWorth: { ...data.netWorth, changeCents: -100 },
    };
    const hs = fallbackHeadlines(d, usd);
    expect(hs.some((x) => x.includes('Net worth down'))).toBe(true);
    expect(hs.some((x) => x.includes('down $90.00'))).toBe(true);
    const up = fallbackHeadlines(
      { ...data, movers: { up: [{ ...firstCategory, deltaCents: 9_000 }], down: [] } },
      usd,
    );
    expect(up.some((x) => x.includes('up $90.00'))).toBe(true);
  });
  it('changelog filters by month', () => {
    expect(changelogFor('2026-11').length).toBeGreaterThan(0);
    expect(changelogFor('1999-01')).toEqual([]);
  });
});

describe('firstSentence', () => {
  it('takes the opening sentence only', () => {
    expect(firstSentence('A steady month. Groceries ran higher.')).toBe('A steady month.');
    expect(firstSentence('  Up $1.50 on gas!  Then more.')).toBe('Up $1.50 on gas!');
  });
  it('keeps a single unpunctuated line whole', () => {
    expect(firstSentence('A steady month')).toBe('A steady month');
  });
  it('cuts an over-long sentence at a word', () => {
    const out = firstSentence(`${'word '.repeat(60)}end.`, 40);
    expect(out.length).toBeLessThanOrEqual(40);
    expect(out.endsWith('…')).toBe(true);
    expect(out).not.toMatch(/wor…$/);
  });
  it('is empty without a story', () => {
    expect(firstSentence('   ')).toBe('');
  });
});

describe('clipping and drift', () => {
  it('clips at the end of a sentence, not mid-word', () => {
    const text = 'First point made. Second point goes on and on and on past the limit.';
    expect(clipText(text, 40)).toBe('First point made.');
    expect(clipText('Short.', 40)).toBe('Short.');
  });
  it('clips at a word with an ellipsis when no sentence ends in reach', () => {
    const out = clipText('alpha beta gamma delta epsilon zeta', 20);
    expect(out).toBe('alpha beta gamma…');
    expect(out.length).toBeLessThanOrEqual(20);
  });
  it('flags drift only past the threshold, in either direction', () => {
    const stored = { spentCents: 300_000, incomeCents: 500_000 };
    expect(figuresDrift(stored, { spentCents: 304_999, incomeCents: 500_000 })).toBeNull();
    expect(figuresDrift(stored, { spentCents: 305_000, incomeCents: 500_000 })).toEqual({
      spentCents: 5_000,
      incomeCents: 0,
    });
    expect(figuresDrift(stored, { spentCents: 290_000, incomeCents: 500_000 })?.spentCents).toBe(
      -10_000,
    );
  });
});

describe('newsletter narrative', () => {
  const block = {
    title: 'Groceries crept, gas slid',
    lead: 'You spent $1,180 on groceries, up from $980.',
    points: [{ label: "What's the point?", text: 'Mostly timing.' }],
    aside: 'Think of it as a thermostat tax.',
  };
  const full = {
    ...blankNarrative(),
    story: block,
    quickHits: [{ lead: 'Mortgage steady', text: 'Principal paid down $610.' }],
    calendar: [{ when: 'Dec 15', text: 'Check the holiday budget.' }],
  };
  it('parses the new shape, defaults the old fields, and tells the shapes apart', () => {
    const n = parseNarrative(JSON.stringify({ ...full, summary: undefined }));
    expect(n?.story.title).toBe('Groceries crept, gas slid');
    expect(n?.chips).toEqual([]);
    expect(isBriefNarrative(n)).toBe(true);
    expect(isBriefNarrative(blankNarrative())).toBe(false);
    expect(isBriefNarrative(null)).toBe(false);
  });
  it('reads an older stored report without the new fields', () => {
    const old = parseNarrative(
      JSON.stringify({ lifeNote: '', summary: 'Old story.', movers: 'm' }),
    );
    expect(old?.summary).toBe('Old story.');
    expect(old?.story.lead).toBe('');
    expect(old?.quickHits).toEqual([]);
  });
  it('rejects a label outside the fixed set and trims long text', () => {
    const bad = { ...full, story: { ...block, points: [{ label: 'Hot take:', text: 'x' }] } };
    expect(parseNarrative(JSON.stringify(bad))).toBeNull();
    const long = parseNarrative(
      JSON.stringify({
        ...full,
        story: { ...block, lead: 'Word. '.repeat(100) },
      }),
    );
    expect(long?.story.lead.length).toBeLessThanOrEqual(360);
  });
  it('the output schema and the stored shape agree', () => {
    const props = Object.keys(REPORT_JSON_SCHEMA.properties).sort();
    expect(REPORT_JSON_SCHEMA.required.slice().sort()).toEqual(props);
    for (const k of props) expect(Object.keys(blankNarrative())).toContain(k);
  });
});

describe('calendarFacts', () => {
  it('computes real dates by rule', () => {
    const dec = calendarFacts('2026-12');
    expect(dec.map((f) => f.date)).toEqual(['Dec 25', 'Dec 31']);
    expect(calendarFacts('2026-11').map((f) => f.date)).toEqual(['Nov 1', 'Nov 11', 'Nov 26']);
    expect(calendarFacts('2026-11').map((f) => f.what)).toEqual([
      'Clocks fall back',
      'Veterans Day',
      'Thanksgiving',
    ]);
    expect(calendarFacts('2027-01').map((f) => f.date)).toEqual(['Jan 1', 'Jan 15', 'Jan 18']);
    expect(calendarFacts('2027-05').map((f) => f.date)).toEqual(['May 31']);
    expect(calendarFacts('2027-03')[0]?.date).toBe('Mar 14');
  });
  it('is empty for a month with nothing', () => {
    expect(calendarFacts('2026-08')).toEqual([]);
  });
  it('reaches the prompt for the month after the report month', () => {
    const p = buildReportPrompt(data, formatUsd);
    expect(p).toContain('"calendar":{"month":"November"');
    expect(p).toContain('Thanksgiving');
  });
});
