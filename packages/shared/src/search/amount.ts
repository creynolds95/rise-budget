/**
 * Reads a search box entry as a dollar amount, if it is one. Money is integer cents, so the
 * result is a range of cents on the absolute value: "45" is $45.00 to $45.99, "45.2" is
 * $45.20 to $45.29, "45.20" is exactly $45.20. A `$`, thousands commas and a sign are ignored.
 * Anything else (merchant text, three decimals, misplaced commas) is not an amount: null.
 */
export function amountSearchRange(q: string): { minCents: number; maxCents: number } | null {
  const s = q.trim().replace(/^[-+]?\s*\$?\s*/, '');
  const m = /^(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d{0,2}))?$/.exec(s);
  if (!m || (!m[1] && !m[2])) return null;
  const dollars = Number((m[1] ?? '0').replace(/,/g, ''));
  const frac = m[2] ?? '';
  const base = dollars * 100;
  if (frac.length === 2) return { minCents: base + Number(frac), maxCents: base + Number(frac) };
  if (frac.length === 1)
    return { minCents: base + Number(frac) * 10, maxCents: base + Number(frac) * 10 + 9 };
  return { minCents: base, maxCents: base + 99 };
}
