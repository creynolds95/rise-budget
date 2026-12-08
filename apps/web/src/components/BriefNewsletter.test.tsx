import {
  blankNarrative,
  buildCategories,
  topMovers,
  type MonthlyReport,
} from '@rise/shared/report';
import { cleanup, fireEvent, render as baseRender, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MonthlyBrief } from './MonthlyBrief';

afterEach(cleanup);

/** The Brief links into Settings, so it renders inside a router. */
function render(ui: React.ReactElement) {
  const r = baseRender(<MemoryRouter>{ui}</MemoryRouter>);
  return {
    ...r,
    rerender: (next: React.ReactElement) => r.rerender(<MemoryRouter>{next}</MemoryRouter>),
  };
}

// Every name and figure below is invented.
const categories = buildCategories(
  [
    { name: 'Groceries', cents: 118_000 },
    { name: 'Dining out', cents: 54_000 },
  ],
  [
    { name: 'Groceries', cents: 98_000 },
    { name: 'Dining out', cents: 41_000 },
  ],
  null,
);

const data: MonthlyReport['data'] = {
  savingsDraws: [],
  month: '2026-11',
  partial: false,
  prevMonth: '2026-10',
  prevSparse: false,
  cash: {
    incomeCents: 940_000,
    spentCents: 799_000,
    netCents: 141_000,
    prevIncomeCents: 930_000,
    prevSpentCents: 762_000,
    status: 'surplus',
  },
  categories,
  movers: topMovers(categories),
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
  split: { spendingCents: 799_000, debtPaymentCents: 0, savingsCents: 141_000, retirementCents: 0 },
  budget: null,
  savings: {
    savingsCents: 141_000,
    debtPrincipalCents: 0,
    retirementCents: 0,
    retirementEstimated: false,
    totalCents: 141_000,
    rateBp: 1_500,
    avgRateBp: 1_700,
    basis: 'balances',
  },
  progress: null,
  yoy: [],
  weather: null,
  gas: { region: 'Gulf Coast', monthCents: 302, prevCents: 316, lastYearCents: null },
  outside: {
    savingsRate: { asOf: '2026-09-01', bp: 460, prevBp: 450, yearAgoBp: 480 },
    mortgage30: null,
    prices: [{ label: 'Food at home', asOf: '2026-10-01', yoyBp: 240, momBp: 10 }],
    regionalPrices: [],
    homePrices: null,
    area: null,
    peers: [
      {
        name: 'Couple, one child under 6',
        kind: 'household',
        year: 2024,
        totalCents: 650_000,
        housingCents: 220_000,
        groceriesCents: 109_000,
        diningOutCents: 28_000,
        transportationCents: 90_000,
      },
    ],
  },
  lifeNotes: [],
  profile: '',
  priorities: '',
  lastMonthSaid: '',
  plans: null,
  lastMonthFlags: [],
  sources: [{ name: 'BLS CPI', ok: true, asOf: '2026-10-01' }],
  drift: null,
};

const block = (title: string, lead: string) => ({
  title,
  lead,
  points: [{ label: "What's the point?" as const, text: 'Mostly timing.' }],
  aside: 'Think of it as a thermostat tax.',
});

const narrative = {
  ...blankNarrative(),
  summary: 'You spent $7,990 in November.',
  story: block('A cold November', 'You spent $7,990 in November.'),
  saving: block('Fifteen percent, in reach', 'You kept $1,410, a 15% savings rate.'),
  spending: block('Heat and groceries', 'Groceries rose $200.'),
  peers: block('Your cart, their carts', 'Groceries ran above the peer group.'),
  prices: block('Groceries crept, gas slid', 'Food at home is up 2.4%.'),
  quickHits: [{ lead: 'Loans on track', text: 'Nothing to add.' }],
  calendar: [{ when: 'Dec 25', text: 'Christmas Day.' }],
  followUp: 'Dining out held at $540.',
  peerGroup: 'Couple, one child under 6',
};

const report = (n: MonthlyReport['narrative']): MonthlyReport => ({
  month: '2026-11',
  generatedAt: null,
  model: null,
  data,
  narrative: n,
});

describe('MonthlyBrief', () => {
  it('shows when it was generated, in Central time, and nothing when unknown', () => {
    const { rerender } = render(
      <MonthlyBrief report={{ ...report(narrative), generatedAt: '2026-12-01T15:42:00.000Z' }} />,
    );
    expect(screen.getByTestId('brief-generated').textContent).toBe('Generated Dec 1, 9:42 AM');
    rerender(<MonthlyBrief report={report(narrative)} />);
    expect(screen.queryByTestId('brief-generated')).toBeNull();
  });

  it('draws the newsletter: a tag over each headline, a lead, a labelled point', () => {
    render(<MonthlyBrief report={report(narrative)} />);
    expect(screen.getByRole('heading', { name: 'A cold November' })).toBeTruthy();
    expect(screen.getByText('The story')).toBeTruthy();
    expect(screen.getAllByText("What's the point?").length).toBe(5);
    expect(screen.getByText('Loans on track.')).toBeTruthy();
    expect(screen.getByText('Dec 25')).toBeTruthy();
    expect(screen.queryByText('Question for you')).toBeNull();
    expect(screen.getByTestId('report-since').textContent).toContain('Dining out held at');
    fireEvent.click(screen.getByRole('button', { name: 'How this brief was made' }));
    expect(screen.getByTestId('report-sources').textContent).toContain('BLS CPI');
  });

  it('bolds figures in tabular numerals', () => {
    render(<MonthlyBrief report={report(narrative)} />);
    const story = screen.getByTestId('report-summary');
    const fig = within(story).getAllByText('$7,990')[0] as HTMLElement;
    expect(fig.tagName).toBe('B');
    expect(fig.className).toContain('money');
  });

  it('shows the peer table with the chosen group, and U.S. only when none was chosen', () => {
    const { rerender } = render(<MonthlyBrief report={report(narrative)} />);
    expect(screen.getByText('Peers', { selector: 'p' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Peers' })).toBeTruthy();
    rerender(<MonthlyBrief report={report({ ...narrative, peerGroup: '' })} />);
    expect(screen.queryByRole('columnheader', { name: 'Peers' })).toBeNull();
  });

  it('skips a section with no lead, and gives older and figures-only reports the card layout', () => {
    const { rerender } = render(
      <MonthlyBrief
        report={report({
          ...narrative,
          peers: blankNarrative().peers,
          prices: blankNarrative().prices,
        })}
      />,
    );
    expect(screen.queryByText('Peers')).toBeNull();
    expect(screen.queryByText('Prices')).toBeNull();
    rerender(<MonthlyBrief report={report({ ...blankNarrative(), summary: 'Old story.' })} />);
    expect(screen.getByText('Old story.')).toBeTruthy();
    expect(screen.queryByText('The story')).toBeNull();
    rerender(<MonthlyBrief report={report(null)} />);
    expect(screen.getByTestId('monthly-report')).toBeTruthy();
    expect(screen.queryByText('The story')).toBeNull();
  });

  it('rates a section with the thumbs, and shows none in a static render', () => {
    const onVote = vi.fn();
    const { rerender } = render(<MonthlyBrief report={report(narrative)} />);
    expect(screen.queryByTestId('vote-story-up')).toBeNull();
    rerender(
      <MonthlyBrief
        report={report(narrative)}
        voting={{ votes: { story: 'up' }, pending: false, onVote }}
      />,
    );
    const up = screen.getByTestId('vote-story-up');
    expect(up.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(up);
    expect(onVote).toHaveBeenCalledWith('story', null);
    fireEvent.click(screen.getByTestId('vote-prices-down'));
    expect(onVote).toHaveBeenCalledWith('prices', 'down');
  });

  it('keeps the owner-run controls: run again, and the late-change banner', () => {
    const onWrite = vi.fn();
    render(
      <MonthlyBrief
        report={report(narrative)}
        controls={{ keySet: true, writing: false, failed: false, onWrite, lifeNote: null }}
      />,
    );
    // The run report is behind the header's info icon, not at the foot of the brief.
    expect(screen.queryByRole('button', { name: 'Run again' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'How this brief was made' }));
    expect(screen.getByTestId('run-report').textContent).toContain('Figures only');
    fireEvent.click(screen.getByRole('button', { name: 'Run again' }));
    expect(onWrite).toHaveBeenCalled();
  });
});
