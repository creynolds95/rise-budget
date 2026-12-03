import { afterEach, describe, expect, it } from 'vitest';
import { axisLabel } from './chart';
import { maskText, MONEY_MASK, setDemo } from './demo';
import { formatBalance, formatCents } from './money';

afterEach(() => setDemo(false));

describe('demo mode', () => {
  it('shows real amounts when off', () => {
    expect(formatCents(123456)).toBe('$1,234.56');
    expect(axisLabel(200000)).toBe('$2K');
  });

  it('masks every amount with a fixed-width mask when on', () => {
    setDemo(true);
    for (const c of [0, 5, -123456, 987654321]) {
      expect(formatCents(c)).toBe(MONEY_MASK);
      expect(formatCents(c, { whole: true, sign: 'always' })).toBe(MONEY_MASK);
      expect(formatBalance(c)).toBe(MONEY_MASK);
    }
    expect(axisLabel(200000)).toBe(MONEY_MASK);
  });

  it('masks amounts and percentages inside written text', () => {
    setDemo(true);
    expect(maskText('Spent $1,234.50 (up 12.5%) on food, -$40 under')).toBe(
      'Spent $XXXX (up XX%) on food, $XXXX under',
    );
  });

  it('leaves text alone when off, and turns back off cleanly', () => {
    setDemo(true);
    setDemo(false);
    expect(maskText('Spent $5')).toBe('Spent $5');
  });
});
