import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { b64urlEncode } from '../src/lib/crypto';
import { notifyBriefNotes, notifyBriefReady, runPush } from '../src/lib/push';
import { refreshRecurring } from '../src/lib/recurring';
import { getUser, saveReportRow } from '../src/db';
import { call, signedInUser } from './helpers/http';

/** A made-up device: a real P-256 key so the payload can be encrypted to it. */
async function device(endpoint = 'https://push.example/device-1') {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair;
  const pub = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
  return {
    endpoint,
    keys: {
      p256dh: b64urlEncode(pub),
      auth: b64urlEncode(crypto.getRandomValues(new Uint8Array(16))),
    },
  };
}

async function setup() {
  const u = await signedInUser();
  const api = (method: string, path: string, body?: unknown) =>
    call(method, path, { access: u.access, body });
  const card = (await api('POST', '/accounts', { name: 'Card', kind: 'credit' })).json;
  const add = async (postedAt: string, amountCents: number, descriptor: string) =>
    (await api('POST', '/transactions', { accountId: card.id, postedAt, amountCents, descriptor }))
      .json as { id: string };
  return { ...u, api, add };
}

/** Every push service request, answered with `status`. */
function pushService(status = 201) {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(null, { status }));
}

const NOW = new Date('2026-10-08T15:00:00Z'); // a Thursday

afterEach(() => vi.restoreAllMocks());

describe('push notifications (SPEC §8.2)', () => {
  it('hands out one sender key, kept for good', async () => {
    const s = await setup();
    const a = (await s.api('GET', '/push/key')).json.publicKey as string;
    const b = (await s.api('GET', '/push/key')).json.publicKey as string;
    expect(a).toMatch(/^[A-Za-z0-9_-]{87}$/);
    expect(b).toBe(a);
  });

  it('only takes https endpoints', async () => {
    const s = await setup();
    const d = await device('http://push.example/x');
    expect((await s.api('POST', '/push/subscriptions', d)).status).toBe(400);
  });

  it('starts a new device from now, then tells each new thing once', async () => {
    const s = await setup();
    await s.api('PATCH', '/me/settings', { push: { duplicate: true } });
    await s.add('2026-10-05', 4_250, 'CORNER GARAGE');
    await s.add('2026-10-06', 4_250, 'CORNER GARAGE');
    await refreshRecurring(env.DB, s.userId, '2026-10-08');
    // Already flagged before the device signed up: not pushed.
    expect((await s.api('POST', '/push/subscriptions', await device())).status).toBe(204);
    const service = pushService();
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 0, notices: 0 });

    await s.add('2026-10-07', 9_900, 'HARDWARE BARN');
    await s.add('2026-10-07', 9_900, 'HARDWARE BARN');
    await refreshRecurring(env.DB, s.userId, '2026-10-08');
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 1, notices: 1 });
    const [url, init] = service.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://push.example/device-1');
    expect((init.headers as Record<string, string>)['Content-Encoding']).toBe('aes128gcm');
    expect((init.headers as Record<string, string>).Authorization).toMatch(/^vapid t=.+, k=/);
    // The next run has nothing new.
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 0, notices: 0 });
  });

  it('skips the kinds the owner turned off', async () => {
    const s = await setup();
    await s.api('POST', '/push/subscriptions', await device());
    pushService();
    // Duplicates are off by default.
    await s.add('2026-10-07', 9_900, 'HARDWARE BARN');
    await s.add('2026-10-07', 9_900, 'HARDWARE BARN');
    await refreshRecurring(env.DB, s.userId, '2026-10-08');
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 0, notices: 0 });
  });

  it('never pushes a kind hidden in the app', async () => {
    const s = await setup();
    await s.api('PATCH', '/me/settings', {
      push: { duplicate: true },
      alerts: {
        priceUp: true,
        doubleCharge: true,
        duplicate: false,
        unusual: true,
        firstTime: true,
      },
    });
    await s.api('POST', '/push/subscriptions', await device());
    pushService();
    await s.add('2026-10-07', 9_900, 'HARDWARE BARN');
    await s.add('2026-10-07', 9_900, 'HARDWARE BARN');
    await refreshRecurring(env.DB, s.userId, '2026-10-08');
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 0, notices: 0 });
  });

  it('tells a Surplus dip once, and again only after it recovers', async () => {
    const s = await setup();
    await s.api('POST', '/accounts', { name: 'Checking', kind: 'depository' });
    await s.api('PATCH', '/me/settings', { push: { surplusNegative: true }, cushionCents: 0 });
    await s.api('POST', '/push/subscriptions', await device());
    pushService();
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 0, notices: 0 });
    await s.api('PATCH', '/me/settings', { cushionCents: 50_000 });
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 1, notices: 1 });
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 0, notices: 0 });
    await s.api('PATCH', '/me/settings', { cushionCents: 0 });
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 0, notices: 0 });
    await s.api('PATCH', '/me/settings', { cushionCents: 50_000 });
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 1, notices: 1 });
  });

  it('sends one review count per sync that brought in rows, never per transaction, none at zero', async () => {
    const s = await setup();
    await s.api('PATCH', '/me/settings', { push: { toReview: true } });
    await s.api('POST', '/push/subscriptions', await device());
    pushService();
    expect(await runPush(s.userId, env.DB, NOW, 'run-0')).toEqual({ sent: 0, notices: 0 });
    for (const d of ['2026-10-06', '2026-10-07', '2026-10-07']) await s.add(d, 1_000, `SHOP ${d}`);
    await env.DB.prepare("UPDATE txn SET review_state = 'needs_review' WHERE user_id = ?1")
      .bind(s.userId)
      .run();
    // A run with nothing new says nothing, even with items waiting.
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 0, notices: 0 });
    expect(await runPush(s.userId, env.DB, NOW, 'run-1')).toEqual({ sent: 1, notices: 1 });
    expect(await runPush(s.userId, env.DB, NOW, 'run-1')).toEqual({ sent: 0, notices: 0 });
    expect(await runPush(s.userId, env.DB, NOW, 'run-2')).toEqual({ sent: 1, notices: 1 });
  });

  it('sends nothing, and reads nothing more, with no device signed up', async () => {
    const s = await setup();
    const service = pushService();
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 0, notices: 0 });
    expect(service).not.toHaveBeenCalled();
  });

  it('drops a device the browser unsubscribed', async () => {
    const s = await setup();
    await s.api('POST', '/push/subscriptions', await device());
    pushService(410);
    expect((await s.api('POST', '/push/test')).status).toBe(409);
    const { results } = await env.DB.prepare('SELECT id FROM push_subscription WHERE user_id = ?1')
      .bind(s.userId)
      .all();
    expect(results).toHaveLength(0);
  });

  it('sends a test, and a device can sign itself off', async () => {
    const s = await setup();
    const d = await device();
    await s.api('POST', '/push/subscriptions', d);
    await s.api('POST', '/push/subscriptions', d); // the same device again: still one
    pushService();
    expect((await s.api('POST', '/push/test')).json).toEqual({ sent: 1 });
    expect((await s.api('DELETE', '/push/subscriptions', { endpoint: d.endpoint })).status).toBe(
      204,
    );
    expect((await s.api('POST', '/push/test')).status).toBe(409);
  });

  it('tells a bank needing a look once, and the Sunday recap', async () => {
    const s = await setup();
    await s.api('POST', '/push/subscriptions', await device());
    const service = pushService();
    await env.DB.prepare(
      `INSERT INTO sync_run (id, user_id, started_at, finished_at, status, accounts_touched,
         rows_inserted, rows_updated, error_json)
       VALUES ('run-1', ?1, '2025-01-05T12:00:00Z', '2025-01-05T12:00:05Z', 'partial', 1, 0, 0, ?2)`,
    )
      .bind(s.userId, JSON.stringify([{ accountId: null, message: 'Made-up Bank: auth required' }]))
      .run();
    await s.add('2025-01-01', 2_000, 'CORNER CAFE');
    const sunday = new Date('2025-01-05T15:00:00Z');
    expect(await runPush(s.userId, env.DB, sunday)).toEqual({ sent: 2, notices: 2 });
    expect(service).toHaveBeenCalledTimes(2);
    expect(await runPush(s.userId, env.DB, sunday)).toEqual({ sent: 0, notices: 0 });
  });

  it('tells deposits to a chosen account, never market moves, and each only once', async () => {
    const s = await setup();
    const k = (await s.api('POST', '/accounts', { name: 'Example 401k', kind: 'investment' }))
      .json as { id: string };
    await s.api('POST', `/accounts/${k.id}/snapshots`, {
      asOf: '2026-10-01',
      balanceCents: 5_000_000,
    });
    await s.api('PATCH', '/me/settings', {
      balanceAlerts: { minCents: 10_000, accounts: [{ accountId: k.id, mode: 'deposits' }] },
    });
    await s.api('POST', '/push/subscriptions', await device());
    pushService();
    // A market swing moves the balance: not a deposit, so not told.
    await s.api('POST', `/accounts/${k.id}/snapshots`, {
      asOf: '2026-10-07',
      balanceCents: 5_400_000,
    });
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 0, notices: 0 });
    const dep = (postedAt: string, amountCents: number) =>
      s.api('POST', '/transactions', {
        accountId: k.id,
        postedAt,
        amountCents,
        descriptor: 'EMPLOYER CONTRIBUTION',
      });
    await dep('2026-10-07', -40_000);
    await dep('2026-10-07', -2_000); // under the minimum
    await dep('2026-09-01', -40_000); // too old to be news
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 1, notices: 1 });
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 0, notices: 0 });
  });

  it('tells a manual loan paydown only when that switch is on', async () => {
    const s = await setup();
    const l = (await s.api('POST', '/accounts', { name: 'Example Loan', kind: 'loan' })).json as {
      id: string;
    };
    await s.api('POST', `/accounts/${l.id}/snapshots`, {
      asOf: '2026-09-07',
      balanceCents: -900_000,
    });
    await s.api('POST', `/accounts/${l.id}/snapshots`, {
      asOf: '2026-10-07',
      balanceCents: -870_000,
    });
    await s.api('POST', '/push/subscriptions', await device());
    pushService();
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 0, notices: 0 });
    await s.api('PATCH', '/me/settings', { push: { manualLoan: true } });
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 1, notices: 1 });
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 0, notices: 0 });
  });

  it('tells a balance move on a chosen account, and a paycheck in an income category or from a recurring payer', async () => {
    const s = await setup();
    await s.api('POST', '/push/subscriptions', await device());
    pushService();
    const c = (await s.api('POST', '/accounts', { name: 'Checking', kind: 'depository' })).json as {
      id: string;
    };
    const group = (await s.api('POST', '/category-groups', { name: 'Paychecks', kind: 'income' }))
      .json as { id: string };
    const pay = (await s.api('POST', '/categories', { groupId: group.id, name: 'Salary' }))
      .json as { id: string };
    await s.api('POST', `/accounts/${c.id}/snapshots`, {
      asOf: '2026-10-01',
      balanceCents: 100_000,
    });
    await s.api('POST', `/accounts/${c.id}/snapshots`, {
      asOf: '2026-10-07',
      balanceCents: 400_000,
    });
    await s.api('PATCH', '/me/settings', {
      push: { paycheck: true },
      balanceAlerts: { minCents: 10_000, accounts: [{ accountId: c.id, mode: 'balance' }] },
    });
    await s.api('POST', '/transactions', {
      accountId: c.id,
      postedAt: '2026-10-07',
      amountCents: -300_000,
      descriptor: 'EXAMPLE EMPLOYER PAYROLL',
      categoryId: pay.id,
    });
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 2, notices: 2 });
    expect(await runPush(s.userId, env.DB, NOW)).toEqual({ sent: 0, notices: 0 });
  });
});

describe('Monthly Brief ready push', () => {
  const store = (userId: string, narrative: unknown) =>
    saveReportRow(userId as never, env.DB, {
      periodId: '2026-09',
      generatedAt: '2026-10-01T14:00:00Z',
      model: narrative ? 'claude-haiku-5-5' : 'none',
      dataJson: '{}',
      narrativeJson: JSON.stringify(narrative),
      inputTokens: 0,
      outputTokens: 0,
    });
  const story = {
    summary: 'A steady month, with groceries up. Savings held.',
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
    lifeNote: '',
  };

  async function subscribed() {
    const s = await setup();
    await s.api('POST', '/push/subscriptions', await device());
    return s;
  }

  it('sends the month and the opening sentence to every device', async () => {
    const s = await subscribed();
    await store(s.userId, story);
    const service = pushService();
    expect(await notifyBriefReady(s.userId, env.DB, '2026-09', NOW)).toBe(1);
    expect(service).toHaveBeenCalledTimes(1);
  });

  it('stays quiet for a figures-only brief', async () => {
    const s = await subscribed();
    await store(s.userId, null);
    const service = pushService();
    expect(await notifyBriefReady(s.userId, env.DB, '2026-09', NOW)).toBe(0);
    expect(service).not.toHaveBeenCalled();
  });

  it('stays quiet when the Alerts switch or the push switch is off', async () => {
    const s = await subscribed();
    await store(s.userId, story);
    const service = pushService();
    await s.api('PATCH', '/me/settings', { push: { monthlyReport: false } });
    expect(await notifyBriefReady(s.userId, env.DB, '2026-09', NOW)).toBe(0);
    await s.api('PATCH', '/me/settings', { push: { monthlyReport: true } });
    const me = (await s.api('GET', '/me')).json;
    await s.api('PATCH', '/me/settings', {
      alerts: { ...me.settings.alerts, monthlyReport: false },
    });
    expect(await notifyBriefReady(s.userId, env.DB, '2026-09', NOW)).toBe(0);
    expect(service).not.toHaveBeenCalled();
  });

  it('does nothing with no device signed up', async () => {
    const s = await setup();
    await store(s.userId, story);
    expect(await notifyBriefReady(s.userId, env.DB, '2026-09', NOW)).toBe(0);
  });
});

describe('last-day brief notes nudge', () => {
  // 18:00 Central on the last day of the month; the test user's zone is America/Chicago.
  const EVENING = new Date('2026-12-31T00:00:00Z'); // 6 pm on Dec 30: not the last day
  const LAST_EVENING = new Date('2026-12-31T23:00:00Z'); // 5 pm Dec 31
  const LAST_NOON = new Date('2026-12-31T18:00:00Z'); // noon Dec 31

  async function subscribed() {
    const s = await setup();
    await s.api('POST', '/push/subscriptions', await device());
    return s;
  }
  const nudge = async (userId: string, at: Date) => {
    const user = await getUser(userId as never, env.DB);
    if (!user) throw new Error('no user');
    return notifyBriefNotes(userId as never, env.DB, user, at);
  };

  it('asks once, in the evening of the last day', async () => {
    const s = await subscribed();
    const service = pushService();
    expect(await nudge(s.userId, EVENING)).toBe(0);
    expect(await nudge(s.userId, LAST_NOON)).toBe(0);
    expect(await nudge(s.userId, LAST_EVENING)).toBe(1);
    expect(await nudge(s.userId, LAST_EVENING)).toBe(0);
    expect(service).toHaveBeenCalledTimes(1);
  });

  it('stays quiet once a kept note covers the month, or the switch is off', async () => {
    const s = await subscribed();
    const service = pushService();
    await s.api('PATCH', '/me/settings', {
      monthlyReport: { lifeNotes: [{ month: '2026-12', text: 'Vet bill', status: 'kept' }] },
    });
    expect(await nudge(s.userId, LAST_EVENING)).toBe(0);
    await s.api('PATCH', '/me/settings', { monthlyReport: { lifeNotes: [] } });
    await s.api('PATCH', '/me/settings', { push: { monthlyReport: false } });
    expect(await nudge(s.userId, LAST_EVENING)).toBe(0);
    expect(service).not.toHaveBeenCalled();
  });
});
