import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { call, signedInUser } from './helpers/http';

const MONTH = '2026-09';

async function setup() {
  const u = await signedInUser();
  const api = (method: string, path: string, body?: unknown) =>
    call(method, path, { access: u.access, body });
  const expense = (await api('POST', '/category-groups', { name: 'Everyday', kind: 'expense' }))
    .json;
  const income = (await api('POST', '/category-groups', { name: 'Income', kind: 'income' })).json;
  const home = (await api('POST', '/categories', { groupId: expense.id, name: 'Home Maintenance' }))
    .json;
  const car = (await api('POST', '/categories', { groupId: expense.id, name: 'Car' })).json;
  const savings = (
    await api('POST', '/categories', { groupId: expense.id, name: 'Savings', isSavings: true })
  ).json;
  const pay = (await api('POST', '/categories', { groupId: income.id, name: 'Paycheck' })).json;
  await api('PATCH', `/allocations/${MONTH}:${home.id}`, { plannedCents: 47_500 });
  return { ...u, api, home, car, savings, pay };
}

/** A transaction with one split; returns the txn id. */
async function txn(userId: string, categoryId: string, amountCents: number, date = '2026-09-12') {
  const db = env.DB;
  const acct = crypto.randomUUID();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        "INSERT INTO account (id, user_id, name, kind, source, created_at) VALUES (?1, ?2, 'Savings acct', 'depository', 'manual', ?3)",
      )
      .bind(acct, userId, now),
    db
      .prepare(
        `INSERT INTO txn (id, user_id, account_id, posted_at, amount_cents, descriptor_raw, merchant_normalized,
           is_transfer, review_state, source, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 'X', 'X', 0, 'reviewed', 'manual', ?6, ?6)`,
      )
      .bind(id, userId, acct, date, amountCents, now),
    db
      .prepare(
        'INSERT INTO split (id, user_id, txn_id, category_id, amount_cents, period_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6)',
      )
      .bind(crypto.randomUUID(), userId, id, categoryId, amountCents, date.slice(0, 7)),
  ]);
  return id;
}

type S = Awaited<ReturnType<typeof setup>>;
const view = async (s: S) => (await s.api('GET', `/periods/${MONTH}`)).json;
const planned = (v: { categories: { categoryId: string; plannedCents: number }[] }, id: string) =>
  v.categories.find((c) => c.categoryId === id)?.plannedCents;

describe('savings withdrawal assigning', () => {
  it('raises the funded category plan by the amount and uses up that much funding', async () => {
    const s = await setup();
    const w = await txn(s.userId, s.savings.id, -140_000);
    const before = await view(s);
    expect(planned(before, s.home.id)).toBe(47_500);

    const put = await s.api('PUT', '/savings-assignments', { txnId: w, categoryId: s.home.id });
    expect(put.status).toBe(200);
    expect(put.json).toMatchObject({
      txnId: w,
      categoryId: s.home.id,
      periodId: MONTH,
      amountCents: 140_000,
      stale: false,
    });
    const after = await view(s);
    expect(planned(after, s.home.id)).toBe(187_500);
    // The withdrawal already funded the month; assigning spends that funding on the category.
    expect(after.poolCents).toBe(before.poolCents - 140_000);

    const del = await s.api('DELETE', `/savings-assignments/${put.json.id}`);
    expect(del.status).toBe(204);
    const restored = await view(s);
    expect(planned(restored, s.home.id)).toBe(47_500);
    expect(restored.poolCents).toBe(before.poolCents);
  });

  it('assigns a partial amount, never more than the withdrawal', async () => {
    const s = await setup();
    const w = await txn(s.userId, s.savings.id, -140_000);
    const over = await s.api('PUT', '/savings-assignments', {
      txnId: w,
      categoryId: s.home.id,
      amountCents: 140_001,
    });
    expect(over.status).toBe(400);
    const part = await s.api('PUT', '/savings-assignments', {
      txnId: w,
      categoryId: s.home.id,
      amountCents: 50_000,
    });
    expect(part.json.amountCents).toBe(50_000);
    expect(planned(await view(s), s.home.id)).toBe(97_500);
  });

  it('re-assigning moves the raise to the new category, once', async () => {
    const s = await setup();
    const w = await txn(s.userId, s.savings.id, -20_000);
    await s.api('PUT', '/savings-assignments', { txnId: w, categoryId: s.home.id });
    await s.api('PUT', '/savings-assignments', { txnId: w, categoryId: s.car.id });
    const v = await view(s);
    expect(planned(v, s.home.id)).toBe(47_500);
    expect(planned(v, s.car.id)).toBe(20_000);
    const list = await s.api('GET', `/savings-assignments?period=${MONTH}`);
    expect(list.json).toHaveLength(1);
    // Same category again does not stack.
    await s.api('PUT', '/savings-assignments', { txnId: w, categoryId: s.car.id });
    expect(planned(await view(s), s.car.id)).toBe(20_000);
  });

  it('refuses a deposit, a non-savings charge, and savings or income as the target', async () => {
    const s = await setup();
    const deposit = await txn(s.userId, s.savings.id, 100_000);
    const spend = await txn(s.userId, s.car.id, -5_000);
    const w = await txn(s.userId, s.savings.id, -10_000);
    for (const t of [deposit, spend]) {
      expect(
        (await s.api('PUT', '/savings-assignments', { txnId: t, categoryId: s.home.id })).status,
      ).toBe(400);
    }
    for (const c of [s.savings, s.pay]) {
      expect(
        (await s.api('PUT', '/savings-assignments', { txnId: w, categoryId: c.id })).status,
      ).toBe(400);
    }
  });

  it("will not touch another user's withdrawal", async () => {
    const a = await setup();
    const b = await setup();
    const w = await txn(b.userId, b.savings.id, -10_000);
    const r = await a.api('PUT', '/savings-assignments', { txnId: w, categoryId: a.home.id });
    expect(r.status).toBe(400);
  });

  it('flags an assignment stale when the withdrawal is dropped; removing still restores the plan', async () => {
    const s = await setup();
    const w = await txn(s.userId, s.savings.id, -30_000);
    const put = await s.api('PUT', '/savings-assignments', { txnId: w, categoryId: s.home.id });
    await env.DB.prepare("UPDATE txn SET review_state = 'dropped' WHERE id = ?1").bind(w).run();
    const list = await s.api('GET', `/savings-assignments?category=${s.home.id}`);
    expect(list.json[0]).toMatchObject({ id: put.json.id, stale: true });
    await s.api('DELETE', `/savings-assignments/${put.json.id}`);
    expect(planned(await view(s), s.home.id)).toBe(47_500);
  });

  it('removing never takes a plan below zero after the owner lowered it', async () => {
    const s = await setup();
    const w = await txn(s.userId, s.savings.id, -30_000);
    const put = await s.api('PUT', '/savings-assignments', { txnId: w, categoryId: s.home.id });
    await s.api('PATCH', `/allocations/${MONTH}:${s.home.id}`, { plannedCents: 10_000 });
    await s.api('DELETE', `/savings-assignments/${put.json.id}`);
    expect(planned(await view(s), s.home.id)).toBe(0);
  });
});
