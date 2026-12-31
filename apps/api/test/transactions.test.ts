import { env } from 'cloudflare:workers';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { deleteTransaction, getTransactionRow, type TxnRow } from '../src/db';
import { call, signedInUser } from './helpers/http';

async function setup() {
  const u = await signedInUser();
  const api = (method: string, path: string, body?: unknown) =>
    call(method, path, { access: u.access, body });
  await api('PATCH', '/periods/2026-09', { expectedIncomeCents: 500_000 });
  const group = (await api('POST', '/category-groups', { name: 'Everyday', kind: 'expense' })).json;
  const home = (await api('POST', '/categories', { groupId: group.id, name: 'Home' })).json;
  const kids = (await api('POST', '/categories', { groupId: group.id, name: 'Kids' })).json;
  const card = (await api('POST', '/accounts', { name: 'Apple Card', kind: 'credit' })).json;
  const add = (
    postedAt: string,
    amountCents: number,
    descriptor = 'AMZN Mktp US*2K1AB3CD4',
    categoryId?: string,
  ) =>
    api('POST', '/transactions', {
      accountId: card.id,
      postedAt,
      amountCents,
      descriptor,
      categoryId,
    });
  return { ...u, api, home, kids, card, add };
}

const spentIn = async (s: Awaited<ReturnType<typeof setup>>, period: string, categoryId: string) =>
  (await s.api('GET', `/periods/${period}`)).json.categories.find(
    (c: { categoryId: string }) => c.categoryId === categoryId,
  ).spentCents;

describe('T21 transactions & splits', () => {
  it('manual entry normalises the merchant; a category with no signal still gets one (H1)', async () => {
    const s = await setup();
    const t = await s.add('2026-09-05', 4_599);
    expect(t.status).toBe(201);
    expect(t.json).toMatchObject({
      merchantNormalized: 'Amazon Marketplace',
      // No rule, memory, or recurring match for this merchant — falls back to the catch-all,
      // but it's never left categoryless, and it counts as real spending right away.
      reviewState: 'needs_review',
      splits: [{ amountCents: 4_599 }],
    });
    const other = (await s.api('GET', '/category-groups')).json.find(
      (g: { name: string }) => g.name === 'Other',
    );
    expect(other).toBeTruthy();
    expect(await spentIn(s, '2026-09', s.home.id)).toBe(0);
  });

  it('picking a category by hand on manual entry is reviewed on the spot', async () => {
    const s = await setup();
    const t = await s.add('2026-09-05', 4_599, undefined, s.home.id);
    expect(t.json).toMatchObject({
      reviewState: 'reviewed',
      splits: [{ categoryId: s.home.id, amountCents: 4_599 }],
    });
    expect(await spentIn(s, '2026-09', s.home.id)).toBe(4_599);
  });

  it('setting a category is one implicit split of the whole amount', async () => {
    const s = await setup();
    const t = await s.add('2026-09-05', 4_599);
    const res = await s.api('PATCH', `/transactions/${t.json.id}`, {
      categoryId: s.home.id,
      notes: 'filters',
    });
    expect(res.json.splits).toMatchObject([
      { categoryId: s.home.id, amountCents: 4_599, periodId: '2026-09' },
    ]);
    expect(res.json.notes).toBe('filters');
    expect(await spentIn(s, '2026-09', s.home.id)).toBe(4_599);
  });

  it('splits must sum exactly to the parent (edge 11)', async () => {
    const s = await setup();
    const t = await s.add('2026-09-05', 10_000);
    const bad = await s.api('POST', `/transactions/${t.json.id}/splits`, {
      splits: [
        { categoryId: s.home.id, amountCents: 6_000 },
        { categoryId: s.kids.id, amountCents: 3_999 },
      ],
    });
    expect(bad.status).toBe(422);
    expect(bad.json.error).toMatchObject({
      code: 'SPLITS_DO_NOT_SUM',
      detail: { expectedCents: 10_000, actualCents: 9_999 },
    });
    // Rejected — the original auto-guess split (H1) is untouched, not wiped.
    expect((await s.api('GET', `/transactions/${t.json.id}`)).json.splits).toMatchObject([
      { amountCents: 10_000 },
    ]);

    const ok = await s.api('POST', `/transactions/${t.json.id}/splits`, {
      splits: [
        { categoryId: s.home.id, amountCents: 6_000 },
        { categoryId: s.kids.id, amountCents: 4_000 },
      ],
    });
    expect(ok.status).toBe(200);
    expect(await spentIn(s, '2026-09', s.home.id)).toBe(6_000);
    expect(await spentIn(s, '2026-09', s.kids.id)).toBe(4_000);
  });

  it('a split into a past month changes that month and carries on with no confirmation (edge 5)', async () => {
    // Carry only flows from months that have ended.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-15T18:00:00Z'));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const s = await setup();
    await s.api('PATCH', '/periods/2026-10', { expectedIncomeCents: 100_000 });
    await s.api('PATCH', '/periods/2026-11', { expectedIncomeCents: 100_000 });
    await s.api('PATCH', `/allocations/2026-10:${s.home.id}`, { plannedCents: 20_000 });
    const carry = async () =>
      (await s.api('GET', '/periods/2026-11')).json.categories.find(
        (c: { categoryId: string }) => c.categoryId === s.home.id,
      ).carriedInCents;
    expect(await carry()).toBe(20_000);

    const late = await s.add('2026-10-29', 4_123);
    await s.api('PATCH', `/transactions/${late.json.id}`, { categoryId: s.home.id });

    expect(await spentIn(s, '2026-10', s.home.id)).toBe(4_123);
    // Carry is at the whole-dollar level: $41.23 counts as $41.
    expect(await carry()).toBe(20_000 - 4_100);
  });

  it('paginates newest first with a stable cursor and filters', async () => {
    const s = await setup();
    for (let d = 1; d <= 55; d++) {
      await s.add(
        `2026-0${d <= 28 ? 8 : 9}-${String(((d - 1) % 28) + 1).padStart(2, '0')}`,
        100 + d,
        `SHOP ${d}`,
      );
    }
    const p1 = await s.api('GET', '/transactions');
    expect(p1.json.items).toHaveLength(50);
    expect(p1.json.nextCursor).toBeTruthy();
    const p2 = await s.api('GET', `/transactions?cursor=${p1.json.nextCursor}`);
    expect(p2.json.items).toHaveLength(5);
    expect(p2.json.nextCursor).toBeNull();
    const ids = new Set([...p1.json.items, ...p2.json.items].map((t: { id: string }) => t.id));
    expect(ids.size).toBe(55);
    const dates = p1.json.items.map((t: { postedAt: string }) => t.postedAt);
    expect([...dates].sort().reverse()).toEqual(dates);

    const sept = await s.api('GET', '/transactions?from=2026-09-01&to=2026-09-30');
    expect(
      sept.json.items.every((t: { postedAt: string }) => t.postedAt.startsWith('2026-09')),
    ).toBe(true);
    expect((await s.api('GET', '/transactions?q=shop%2012')).json.items[0].descriptorRaw).toBe(
      'SHOP 12',
    );
    expect((await s.api('GET', '/transactions?q=100%25')).json.items).toEqual([]);
    expect((await s.api('GET', '/transactions?cursor=***')).status).toBe(400);
  }, 20_000);

  it('filters by category through splits', async () => {
    const s = await setup();
    await s.add('2026-09-02', 500, 'A', s.home.id);
    await s.add('2026-09-03', 700, 'B', s.kids.id);
    const res = await s.api('GET', `/transactions?category=${s.kids.id}`);
    expect(res.json.items.map((t: { descriptorRaw: string }) => t.descriptorRaw)).toEqual(['B']);
  });

  it('filters by several categories and accounts at once', async () => {
    const s = await setup();
    const cash = (await s.api('POST', '/accounts', { name: 'Cash', kind: 'depository' })).json;
    await s.add('2026-09-02', 500, 'A', s.home.id);
    await s.add('2026-09-03', 700, 'B', s.kids.id);
    await s.add('2026-09-04', 900, 'C');
    await s.api('POST', '/transactions', {
      accountId: cash.id,
      postedAt: '2026-09-05',
      amountCents: 300,
      descriptor: 'D',
    });
    const both = await s.api('GET', `/transactions?category=${s.home.id},${s.kids.id}`);
    expect(both.json.items.map((t: { descriptorRaw: string }) => t.descriptorRaw)).toEqual([
      'B',
      'A',
    ]);
    const acct = await s.api('GET', `/transactions?account=${cash.id}`);
    expect(acct.json.items.map((t: { descriptorRaw: string }) => t.descriptorRaw)).toEqual(['D']);
    expect((await s.api('GET', '/transactions?account=,')).status).toBe(400);
  });

  it('excludes categories and accounts', async () => {
    const s = await setup();
    const cash = (await s.api('POST', '/accounts', { name: 'Cash', kind: 'depository' })).json;
    await s.add('2026-09-02', 500, 'A', s.home.id);
    await s.add('2026-09-03', 700, 'B', s.kids.id);
    await s.api('POST', '/transactions', {
      accountId: cash.id,
      postedAt: '2026-09-05',
      amountCents: 300,
      descriptor: 'D',
      categoryId: s.kids.id,
    });
    const names = (r: { json: { items: { descriptorRaw: string }[] } }) =>
      r.json.items.map((t) => t.descriptorRaw);
    expect(names(await s.api('GET', `/transactions?notCategory=${s.kids.id}`))).toEqual(['A']);
    expect(names(await s.api('GET', `/transactions?notAccount=${cash.id}`))).toEqual(['B', 'A']);
    expect(
      names(await s.api('GET', `/transactions?notAccount=${cash.id}&notCategory=${s.kids.id}`)),
    ).toEqual(['A']);
    expect((await s.api('GET', '/transactions?notCategory=,')).status).toBe(400);
  });

  it('filters by direction and amount size', async () => {
    const s = await setup();
    await s.add('2026-09-02', 500, 'small');
    await s.add('2026-09-03', 12_000, 'big');
    await s.add('2026-09-04', -250_000, 'paycheck');
    const names = async (qs: string) =>
      (await s.api('GET', `/transactions?${qs}`)).json.items.map(
        (t: { descriptorRaw: string }) => t.descriptorRaw,
      );
    expect(await names('direction=in')).toEqual(['paycheck']);
    expect(await names('direction=out')).toEqual(['big', 'small']);
    expect(await names('min=1000&max=200000')).toEqual(['big']);
    expect(await names('min=100000')).toEqual(['paycheck']);
  });

  it('sorts by amount with a cursor that neither skips nor repeats', async () => {
    const s = await setup();
    // Ties on amount make the id tiebreak do real work across the page boundary.
    for (let i = 0; i < 60; i++) await s.add('2026-09-10', 100 * (i % 7) + 100, `T${i}`);
    const p1 = await s.api('GET', '/transactions?sort=amount_desc');
    const p2 = await s.api('GET', `/transactions?sort=amount_desc&cursor=${p1.json.nextCursor}`);
    const all = [...p1.json.items, ...p2.json.items] as { id: string; amountCents: number }[];
    expect(new Set(all.map((t) => t.id)).size).toBe(60);
    const amounts = all.map((t) => t.amountCents);
    expect(amounts).toEqual([...amounts].sort((a, b) => b - a));
    const asc = (await s.api('GET', '/transactions?sort=amount_asc')).json.items as {
      amountCents: number;
    }[];
    expect(asc[0]?.amountCents).toBe(100);
    const old = (await s.api('GET', '/transactions?sort=date_asc')).json.items as {
      postedAt: string;
    }[];
    expect(old[0]?.postedAt).toBe('2026-09-10');
    expect((await s.api('GET', '/transactions?sort=sideways')).status).toBe(400);
  }, 20_000);

  it('rejects unknown or foreign categories and accounts; users cannot see each other', async () => {
    const a = await setup();
    const b = await setup();
    const t = await a.add('2026-09-05', 1_000);
    expect(
      (await a.api('PATCH', `/transactions/${t.json.id}`, { categoryId: b.home.id })).status,
    ).toBe(400);
    expect((await b.api('GET', `/transactions/${t.json.id}`)).status).toBe(404);
    expect(
      (
        await b.api('POST', '/transactions', {
          accountId: a.card.id,
          postedAt: '2026-09-01',
          amountCents: 1,
          descriptor: 'x',
        })
      ).status,
    ).toBe(400);
    expect((await b.api('GET', '/transactions')).json.items).toEqual([]);
    expect(
      (await a.api('PATCH', `/transactions/${t.json.id}`, { reviewState: 'dropped' })).status,
    ).toBe(400);
  }, 20_000);

  it('transfers never count toward spent', async () => {
    const s = await setup();
    const pay = await s.add('2026-09-10', 8_450, 'APPLECARD GSBANK PAYMENT', s.home.id);
    // Whether money counts follows the category's `budgeted` flag, not `is_transfer` (A4) — so
    // flipping `is_transfer` alone (no category change) has no effect on spend.
    await env.DB.prepare('UPDATE txn SET is_transfer = 1 WHERE user_id = ?1 AND id = ?2')
      .bind(s.userId, pay.json.id)
      .run();
    expect(await spentIn(s, '2026-09', s.home.id)).toBe(8_450);

    // Marking it a transfer through the real route moves it to the unbudgeted Transfer
    // category, which is what actually stops it counting.
    await env.DB.prepare('UPDATE txn SET is_transfer = 0 WHERE user_id = ?1 AND id = ?2')
      .bind(s.userId, pay.json.id)
      .run();
    await s.api('POST', `/transactions/${String(pay.json.id)}/mark-transfer`);
    expect(await spentIn(s, '2026-09', s.home.id)).toBe(0);
  });

  it('a savings withdrawal recategorized to a budgeted category nets a purchase like a refund (A7)', async () => {
    const s = await setup();
    const furniture = (
      await s.api('POST', '/categories', { groupId: s.home.groupId, name: 'Furniture' })
    ).json;
    // The purchase: $500 of spending filed to Furniture.
    await s.add('2026-09-05', 50_000, 'WEST ELM', furniture.id);
    expect(await spentIn(s, '2026-09', furniture.id)).toBe(50_000);

    // Money arriving from savings to cover it — a transfer leg, initially uncategorised
    // (needs_review, catch-all). Recategorizing it to Furniture, same as any other split, is
    // enough to net the purchase to ~$0 — "transfer" carries no special status of its own (A5).
    const withdrawal = await s.add('2026-09-06', -50_000, 'TRANSFER FROM SAVINGS');
    await s.api('PATCH', `/transactions/${String(withdrawal.json.id)}`, {
      categoryId: furniture.id,
    });
    expect(await spentIn(s, '2026-09', furniture.id)).toBe(0);

    // Variant: the withdrawal leg is split across multiple categories instead of filed whole.
    await s.api('POST', `/transactions/${String(withdrawal.json.id)}/splits`, {
      splits: [
        { categoryId: furniture.id, amountCents: -30_000 },
        { categoryId: s.kids.id, amountCents: -20_000 },
      ],
    });
    expect(await spentIn(s, '2026-09', furniture.id)).toBe(20_000);
    expect(await spentIn(s, '2026-09', s.kids.id)).toBe(-20_000);
  });
});

describe('recurring cash withdrawal / paycheck tag (cash-to-payday tool)', () => {
  it('tags an income transaction as a semimonthly paycheck, using its own amount', async () => {
    const s = await setup();
    const paycheck = await s.add('2026-09-18', -145_019, 'SOUTHWEST AIRLIN PAYROLLACH');
    const tag = await s.api(
      'POST',
      `/transactions/${String(paycheck.json.id)}/recurring-cash-withdrawal`,
      {
        cadence: 'semimonthly',
        dueDate: paycheck.json.postedAt,
        anchorDays: [5, 20],
      },
    );
    expect(tag.status).toBe(201);

    const projection = (await s.api('GET', '/cash-to-payday')).json;
    expect(projection.paySchedules).toContainEqual(
      expect.objectContaining({
        merchant: 'SOUTHWEST AIRLIN PAYROLLACH',
        series: expect.objectContaining({
          cadence: 'semimonthly',
          anchorDays: [5, 20],
          expectedAmountCents: -145_019,
        }),
      }),
    );

    const untag = await s.api(
      'DELETE',
      `/transactions/${String(paycheck.json.id)}/recurring-cash-withdrawal`,
    );
    expect(untag.status).toBe(204);
    const after = (await s.api('GET', '/cash-to-payday')).json;
    expect(after.paySchedules).toEqual([]);
  });

  it('rejects a semimonthly tag with no anchor days', async () => {
    const s = await setup();
    const paycheck = await s.add('2026-09-18', -145_019, 'SOUTHWEST AIRLIN PAYROLLACH');
    const tag = await s.api(
      'POST',
      `/transactions/${String(paycheck.json.id)}/recurring-cash-withdrawal`,
      {
        cadence: 'semimonthly',
        dueDate: paycheck.json.postedAt,
      },
    );
    expect(tag.status).toBe(400);
  });
});

describe('deleting a transaction', () => {
  it('takes its spending with it and is gone', async () => {
    const s = await setup();
    await s.add('2026-09-10', 5_000, 'CHIPOTLE', s.home.id);
    const t = await s.add('2026-09-11', 7_000, 'CHIPOTLE', s.home.id);
    expect(await spentIn(s, '2026-09', s.home.id)).toBe(12_000);
    expect((await s.api('DELETE', `/transactions/${t.json.id}`)).status).toBe(204);
    expect(await spentIn(s, '2026-09', s.home.id)).toBe(5_000);
    expect((await s.api('GET', `/transactions/${t.json.id}`)).status).toBe(404);
    expect((await s.api('DELETE', `/transactions/${t.json.id}`)).status).toBe(404);
  });

  it('refuses while it is half of a linked transfer', async () => {
    const s = await setup();
    const savings = (await s.api('POST', '/accounts', { name: 'Savings', kind: 'depository' }))
      .json;
    const out = await s.add('2026-09-10', 5_000, 'TRANSFER OUT');
    const inn = (
      await s.api('POST', '/transactions', {
        accountId: savings.id,
        postedAt: '2026-09-10',
        amountCents: -5_000,
        descriptor: 'TRANSFER IN',
      })
    ).json;
    await s.api('POST', `/transactions/${out.json.id}/transfer-link`, { otherTxnId: inn.id });
    const r = await s.api('DELETE', `/transactions/${out.json.id}`);
    expect(r.status).toBe(409);
  });

  it('is all or nothing: a delete the database refuses leaves the splits in place', async () => {
    const s = await setup();
    const purchase = await s.add('2026-09-10', 5_000, 'CHIPOTLE', s.home.id);
    const refund = await s.add('2026-09-12', -5_000, 'CHIPOTLE REFUND', s.home.id);
    // Point the refund at the purchase behind the route's back, so the row delete hits the FK.
    await env.DB.prepare('UPDATE txn SET refund_of_id = ?2 WHERE user_id = ?1 AND id = ?3')
      .bind(s.userId, purchase.json.id, refund.json.id)
      .run();
    const row = await getTransactionRow(s.userId, env.DB, purchase.json.id);
    await expect(deleteTransaction(s.userId, env.DB, row as TxnRow)).rejects.toThrow();
    const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM split WHERE txn_id = ?1')
      .bind(purchase.json.id)
      .first<{ n: number }>();
    expect(left?.n).toBe(1);
    expect(await spentIn(s, '2026-09', s.home.id)).toBe(0);
  });
});

describe('unlinking a transfer', () => {
  it('sends a deposit leg to the income catch-all and the outflow leg to Other', async () => {
    const s = await setup();
    const checking = (await s.api('POST', '/accounts', { name: 'Checking', kind: 'depository' }))
      .json;
    const savings = (await s.api('POST', '/accounts', { name: 'Savings', kind: 'depository' }))
      .json;
    const leg = async (accountId: string, amountCents: number, descriptor: string) =>
      (
        await s.api('POST', '/transactions', {
          accountId,
          postedAt: '2026-09-10',
          amountCents,
          descriptor,
        })
      ).json;
    const out = await leg(checking.id, 5_000, 'TRANSFER TO SAVINGS');
    const inn = await leg(savings.id, -5_000, 'TRANSFER FROM CHECKING');
    await s.api('POST', `/transactions/${out.id}/transfer-link`, { otherTxnId: inn.id });
    const r = await s.api('DELETE', `/transactions/${inn.id}/transfer-link`);
    expect(r.status).toBe(200);
    const cats = (await s.api('GET', '/categories')).json as { id: string; name: string }[];
    const nameOf = (id: string) => cats.find((c) => c.id === id)?.name;
    const byId = new Map(
      (r.json.items as { id: string; splits: { categoryId: string }[] }[]).map((t) => [
        t.id,
        t.splits.map((sp) => nameOf(sp.categoryId)),
      ]),
    );
    expect(byId.get(inn.id)).toEqual(['Other Income']);
    expect(byId.get(out.id)).toEqual(['Other']);
    // Eight sequential requests: over the 5 s default on a slow CI runner (timed out at 5.1 s once).
  }, 20_000);
});

describe('refund association', () => {
  it('a refund takes the purchase category, nets spending, and unlinks', async () => {
    const s = await setup();
    const buy = (await s.add('2026-09-05', 10_000, 'TARGET', s.home.id)).json;
    const refund = (await s.add('2026-09-12', -4_000, 'TARGET REFUND', s.kids.id)).json;
    expect(await spentIn(s, '2026-09', s.home.id)).toBe(10_000);
    const r = await s.api('POST', `/transactions/${refund.id}/refund-link`, {
      originalTxnId: buy.id,
    });
    expect(r.status).toBe(200);
    expect(r.json.refundOfId).toBe(buy.id);
    expect(r.json.splits).toMatchObject([{ categoryId: s.home.id, amountCents: -4_000 }]);
    expect(await spentIn(s, '2026-09', s.home.id)).toBe(6_000);
    expect(await spentIn(s, '2026-09', s.kids.id)).toBe(0);
    // the purchase can't be deleted out from under its refund
    expect((await s.api('DELETE', `/transactions/${buy.id}`)).status).toBe(409);
    const u = await s.api('DELETE', `/transactions/${refund.id}/refund-link`);
    expect(u.json.refundOfId).toBeNull();
    expect((await s.api('DELETE', `/transactions/${buy.id}`)).status).toBe(204);
  });

  it('refuses a refund bigger than what is left, and a second link', async () => {
    const s = await setup();
    const buy = (await s.add('2026-09-05', 10_000, 'TARGET', s.home.id)).json;
    const r1 = (await s.add('2026-09-12', -7_000, 'REFUND A')).json;
    const r2 = (await s.add('2026-09-13', -4_000, 'REFUND B')).json;
    const link = (id: string) =>
      s.api('POST', `/transactions/${id}/refund-link`, { originalTxnId: buy.id });
    expect((await link(r1.id)).status).toBe(200);
    expect((await link(r2.id)).status).toBe(422);
    expect((await link(r1.id)).status).toBe(409);
  });

  it('search matches by dollar amount, tolerating $ and commas, either direction', async () => {
    const s = await setup();
    await s.add('2026-09-05', 4_520, 'COFFEE');
    await s.add('2026-09-06', 4_599, 'BOOKS');
    await s.add('2026-09-07', -120_000, 'PAYCHECK');
    await s.add('2026-09-08', 9_900, 'GAS');
    const ids = async (q: string) =>
      (await s.api('GET', `/transactions?q=${encodeURIComponent(q)}`)).json.items
        .map((t: { descriptorRaw: string }) => t.descriptorRaw)
        .sort();
    expect(await ids('45')).toEqual(['BOOKS', 'COFFEE']);
    expect(await ids('$45.20')).toEqual(['COFFEE']);
    expect(await ids('$1,200')).toEqual(['PAYCHECK']);
    expect(await ids('gas')).toEqual(['GAS']);
  });

  it('manual filter returns manual entries; tags can be set on create', async () => {
    const s = await setup();
    const tag = (await s.api('POST', '/tags', { name: 'Trip' })).json;
    const t = await s.api('POST', '/transactions', {
      accountId: s.card.id,
      postedAt: '2026-09-05',
      amountCents: 1_000,
      descriptor: 'CASH',
      tagIds: [tag.id],
    });
    expect(t.status).toBe(201);
    expect(t.json.tagIds).toEqual([tag.id]);
    const m = await s.api('GET', '/transactions?manual=1');
    expect(m.json.items.map((x: { id: string }) => x.id)).toEqual([t.json.id]);
    const bad = await s.api('POST', '/transactions', {
      accountId: s.card.id,
      postedAt: '2026-09-05',
      amountCents: 1_000,
      descriptor: 'X',
      tagIds: ['nope'],
    });
    expect(bad.status).toBe(400);
  });
});

describe('manual transaction templates', () => {
  async function setup() {
    const u = await signedInUser();
    const api = (method: string, path: string, body?: unknown) =>
      call(method, path, { access: u.access, body });
    const card = (await api('POST', '/accounts', { name: 'Card', kind: 'credit' })).json;
    return { ...u, api, card };
  }

  it('saves, reuses with the last amount, and orders most used first', async () => {
    const s = await setup();
    const save = (descriptor: string, amountCents: number, used = false) =>
      s.api('POST', '/txn-templates', { accountId: s.card.id, descriptor, amountCents, used });
    expect((await save('Coffee Shop', 450)).status).toBe(204);
    expect((await save('Gas Station', 3_000)).status).toBe(204);
    await save('coffee shop', 475, true);
    const list = (await s.api('GET', '/txn-templates')).json;
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ descriptor: 'coffee shop', amountCents: 475, useCount: 1 });
  });

  it("rejects another user's account and a non-positive amount", async () => {
    const s = await setup();
    const other = await setup();
    const bad = await s.api('POST', '/txn-templates', {
      accountId: other.card.id,
      descriptor: 'X',
      amountCents: 100,
    });
    expect(bad.status).toBe(404);
    const zero = await s.api('POST', '/txn-templates', {
      accountId: s.card.id,
      descriptor: 'X',
      amountCents: 0,
    });
    expect(zero.status).toBe(400);
  });

  it('is private to its owner and can be deleted', async () => {
    const s = await setup();
    const other = await setup();
    await s.api('POST', '/txn-templates', {
      accountId: s.card.id,
      descriptor: 'A',
      amountCents: 100,
    });
    const id = (await s.api('GET', '/txn-templates')).json[0].id;
    expect((await other.api('GET', '/txn-templates')).json).toEqual([]);
    expect((await other.api('DELETE', `/txn-templates/${id}`)).status).toBe(404);
    expect((await s.api('DELETE', `/txn-templates/${id}`)).status).toBe(204);
    expect((await s.api('GET', '/txn-templates')).json).toEqual([]);
  });
});
