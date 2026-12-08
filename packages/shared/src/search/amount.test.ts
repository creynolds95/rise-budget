import { describe, expect, it } from 'vitest';
import { amountSearchRange } from './amount';

describe('amountSearchRange', () => {
  it('reads whole dollars as that dollar through its last cent', () => {
    expect(amountSearchRange('45')).toEqual({ minCents: 4500, maxCents: 4599 });
  });
  it('reads one decimal as a tenth', () => {
    expect(amountSearchRange('45.2')).toEqual({ minCents: 4520, maxCents: 4529 });
  });
  it('reads two decimals as exact', () => {
    expect(amountSearchRange('45.20')).toEqual({ minCents: 4520, maxCents: 4520 });
  });
  it('tolerates $, commas, spaces and a sign', () => {
    expect(amountSearchRange(' $1,200 ')).toEqual({ minCents: 120000, maxCents: 120099 });
    expect(amountSearchRange('-$3.50')).toEqual({ minCents: 350, maxCents: 350 });
  });
  it('reads a trailing dot as whole dollars', () => {
    expect(amountSearchRange('45.')).toEqual({ minCents: 4500, maxCents: 4599 });
  });
  it('returns null for text, three decimals, or nothing', () => {
    for (const q of ['', 'kroger', '45 mart', '1.234', '$', '.', '12,34']) {
      expect(amountSearchRange(q)).toBeNull();
    }
  });
  it('accepts a leading-dot amount', () => {
    expect(amountSearchRange('.5')).toEqual({ minCents: 50, maxCents: 59 });
  });
});
