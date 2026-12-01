import { describe, expect, it } from 'vitest';
import { homePriceSeries, parseCensus, parseFred, priceOf, rateOf } from './outside';

// Every figure below is invented.
const obs = (rows: [string, string][]) => ({
  observations: rows.map(([date, value]) => ({ date, value })),
});

describe('FRED parsing', () => {
  it('sorts oldest first and skips missing readings', () => {
    const p = parseFred(
      obs([
        ['2026-09-01', '3.8'],
        ['2026-08-01', '.'],
        ['2025-09-01', '4.6'],
      ]),
    );
    expect(p.map((x) => x.date)).toEqual(['2025-09-01', '2026-09-01']);
    expect(p[1]?.hundredths).toBe(380);
    expect(parseFred(null)).toEqual([]);
    expect(parseFred({ observations: [{ date: 'bad', value: '1' }] })).toEqual([]);
  });

  it('reads a rate as of the month end and never sees later data', () => {
    const p = parseFred(
      obs([
        ['2025-09-01', '4.6'],
        ['2026-08-01', '3.5'],
        ['2026-09-01', '3.8'],
        ['2026-10-01', '4.0'],
      ]),
    );
    expect(rateOf(p, '2026-09-30', 20)).toEqual({
      asOf: '2026-09-01',
      bp: 380,
      prevBp: 350,
      yearAgoBp: 460,
    });
    expect(rateOf(p, '2024-01-01', 20)).toBeNull();
  });

  it('gives price change in basis points against a year ago and the previous reading', () => {
    const p = parseFred(
      obs([
        ['2025-10-01', '100'],
        ['2026-09-01', '102'],
        ['2026-10-01', '103'],
      ]),
    );
    expect(priceOf('Groceries', p, '2026-10-31', 20)).toEqual({
      label: 'Groceries',
      asOf: '2026-10-01',
      yoyBp: 300,
      momBp: 98,
    });
    // No reading a year back: the year change is unknown, not zero.
    const short = parseFred(
      obs([
        ['2026-09-01', '102'],
        ['2026-10-01', '103'],
      ]),
    );
    expect(priceOf('x', short, '2026-10-31', 20)?.yoyBp).toBeNull();
  });

  it('builds a state home price series id and rejects junk', () => {
    expect(homePriceSeries('tx')).toBe('TXSTHPI');
    expect(homePriceSeries('Texas')).toBeNull();
  });
});

describe('Census parsing', () => {
  const head = [
    'B19013_001E',
    'B19113_001E',
    'B11001_001E',
    'B11003_003E',
    'B11003_010E',
    'B11003_016E',
    'B25077_001E',
    'B25064_001E',
    'zip code tabulation area',
  ];
  it('turns the ACS row into cents and a household share', () => {
    const a = parseCensus(
      [head, ['85000', '98000', '1000', '200', '20', '60', '310000', '1450', '12345']],
      2024,
    );
    expect(a).toEqual({
      year: 2024,
      medianHouseholdIncomeCents: 8_500_000,
      medianFamilyIncomeCents: 9_800_000,
      kidsShareBp: 2_800,
      medianHomeValueCents: 31_000_000,
      medianRentCents: 145_000,
    });
  });
  it('treats the negative no-estimate sentinels as missing, and needs an income', () => {
    const a = parseCensus(
      [head, ['85000', '-666666666', '1000', '200', '20', '60', '-666666666', '-666666666', '1']],
      2024,
    );
    expect(a).toMatchObject({
      medianFamilyIncomeCents: null,
      medianHomeValueCents: null,
      medianRentCents: null,
    });
    expect(
      parseCensus([head, ['-666666666', '1', '1', '1', '1', '1', '1', '1', '1']], 2024),
    ).toBeNull();
    expect(parseCensus([], 2024)).toBeNull();
    expect(parseCensus('nope', 2024)).toBeNull();
  });
});
