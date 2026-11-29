import { describe, expect, it } from 'vitest';
import { SPLASH_DEFAULTS } from '@rise/shared/schemas';
import { drawNext, splashPool } from './splash';
import { BUILT_IN_QUOTES, BUILT_IN_SCRIPTURE } from './splashQuotes';

/** A repeatable stand-in for Math.random. */
const seeded = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

function drawAll(ids: string[], rounds: number, rand: () => number) {
  let queue: string[] = [];
  let last: string | null = null;
  const out: string[] = [];
  for (let i = 0; i < ids.length * rounds; i++) {
    const n = drawNext(ids, queue, last, rand);
    if (!n) throw new Error('empty');
    out.push(n.id);
    queue = n.queue;
    last = n.id;
  }
  return out;
}

describe('splash rotation', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

  it('shows every line once before any repeats', () => {
    const out = drawAll(ids, 3, seeded(7));
    for (let r = 0; r < 3; r++) {
      expect([...out.slice(r * 7, r * 7 + 7)].sort()).toEqual(ids);
    }
  });

  it('never opens a new round with the line shown last', () => {
    for (let s = 1; s <= 200; s++) {
      const out = drawAll(ids, 4, seeded(s));
      for (let r = 1; r < 4; r++) expect(out[r * 7]).not.toBe(out[r * 7 - 1]);
    }
  });

  it('handles a pool of one', () => {
    expect(drawAll(['x'], 3, seeded(1))).toEqual(['x', 'x', 'x']);
  });

  it('returns nothing for an empty pool', () => {
    expect(drawNext([], [], null)).toBeNull();
  });

  it('drops lines that were removed from the pool', () => {
    const n = drawNext(['a', 'b'], ['gone', 'b', 'a'], null);
    expect(n?.id).toBe('b');
    expect(n?.queue).toEqual(['a']);
  });
});

describe('splash pool', () => {
  it('has at least 31 built-in lines with unique ids', () => {
    const all = [...BUILT_IN_SCRIPTURE, ...BUILT_IN_QUOTES];
    expect(all.length).toBeGreaterThanOrEqual(31);
    expect(new Set(all.map((x) => x.id)).size).toBe(all.length);
  });

  it('adds the owner’s lines to the built-in set', () => {
    const base = splashPool(SPLASH_DEFAULTS).length;
    const pool = splashPool({
      ...SPLASH_DEFAULTS,
      scripture: [{ ref: 'Psalm 1:1', text: 'Blessed is the man' }],
      quotes: [{ author: 'Someone', text: 'A line', source: 'A book' }],
    });
    expect(pool).toHaveLength(base + 2);
    expect(pool.at(-1)?.cite).toBe('Someone, A book');
  });
});
