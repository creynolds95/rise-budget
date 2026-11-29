import type { SplashSettings } from '@rise/shared/schemas';
import { store } from './lock';
import { BRAND_NAME } from './brand';
import { BUILT_IN_QUOTES, BUILT_IN_SCRIPTURE, type SplashItem } from './splashQuotes';

/** Name shown when the owner has not set one. */
export const SPLASH_DEFAULT_NAME = BRAND_NAME || 'Reserve';

const hash = (s: string): string => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

/** Built-in lines plus the ones the owner added, each with an id that survives edits elsewhere. */
export function splashPool(s: SplashSettings): SplashItem[] {
  return [
    ...BUILT_IN_SCRIPTURE,
    ...BUILT_IN_QUOTES,
    ...s.scripture.map((x) => ({
      id: `u:v:${hash(x.ref + x.text)}`,
      text: x.text,
      cite: x.ref,
    })),
    ...s.quotes.map((x) => ({
      id: `u:q:${hash(x.author + x.text)}`,
      text: x.text,
      cite: x.source ? `${x.author}, ${x.source}` : x.author,
    })),
  ];
}

function shuffled<T>(xs: readonly T[], rand: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const t = a[i] as T;
    a[i] = a[j] as T;
    a[j] = t;
  }
  return a;
}

/**
 * Next line to show. The queue is a shuffled bag: every line comes up once before any repeats.
 * When it runs out it is reshuffled, and the line shown last never opens the new round.
 * Ids no longer in the pool (a line the owner removed) are dropped from the queue.
 */
export function drawNext(
  poolIds: readonly string[],
  queue: readonly string[],
  last: string | null,
  rand: () => number = Math.random,
): { id: string; queue: string[] } | null {
  if (poolIds.length === 0) return null;
  const live = new Set(poolIds);
  let q = queue.filter((id) => live.has(id));
  if (q.length === 0) {
    q = shuffled(poolIds, rand);
    // Keep the line shown last from opening the new round.
    if (q.length > 1 && q[0] === last) q = [...q.slice(1), q[0] as string];
  }
  const [id, ...rest] = q;
  return id === undefined ? null : { id, queue: rest };
}

const KEY = { queue: 'rise-splash-queue', last: 'rise-splash-last' } as const;

/** Draw from the device's saved bag and save what is left. */
export function drawAndSave(pool: SplashItem[]): SplashItem | null {
  let queue: string[] = [];
  try {
    const raw = JSON.parse(store.get(KEY.queue) ?? '[]') as unknown;
    if (Array.isArray(raw)) queue = raw.filter((x): x is string => typeof x === 'string');
  } catch {
    queue = [];
  }
  const next = drawNext(
    pool.map((p) => p.id),
    queue,
    store.get(KEY.last),
  );
  if (!next) return null;
  store.set(KEY.queue, JSON.stringify(next.queue));
  store.set(KEY.last, next.id);
  return pool.find((p) => p.id === next.id) ?? null;
}
