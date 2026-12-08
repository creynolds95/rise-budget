import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { homeValueNightly, refreshHomeValue } from '../src/lib/homeValue';
import { call, signedInUser } from './helpers/http';

type U = Awaited<ReturnType<typeof signedInUser>>;
const NOW = new Date('2026-12-08T09:30:00Z');
const key = { RENTCAST_API_KEY: 'test-key' };
const reply = (body: unknown, status = 200) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

async function setup(u: U, valueCents = 30_000_000, address = '1 Example St') {
  const id = (
    await call('POST', '/accounts', { access: u.access, body: { name: 'Home', kind: 'other' } })
  ).json.id as string;
  await call('POST', `/accounts/${id}/snapshots`, {
    access: u.access,
    body: { asOf: '2026-11-01', balanceCents: valueCents },
  });
  await call('PATCH', '/me/settings', {
    access: u.access,
    body: {
      debt: { homeValueAccountId: id },
      homeValue: { address, city: 'Springfield', state: 'st', zip: '00000', auto: true },
    },
  });
  return id;
}
const balance = async (u: U, id: string) =>
  (await call('GET', `/accounts/${id}`, { access: u.access })).json.balanceCents as number;
const hv = async (u: U) => (await call('GET', '/me', { access: u.access })).json.settings.homeValue;

describe('home value refresh', () => {
  it('writes the service value to the home account and records it', async () => {
    const u = await signedInUser();
    const id = await setup(u);
    const r = await refreshHomeValue(env.DB, key, u.userId, NOW, reply({ price: 310_000 }));
    expect(r.outcome).toBe('updated');
    expect(await balance(u, id)).toBe(31_000_000);
    const s = await hv(u);
    expect(s.calls).toEqual(['2026-12-08']);
    expect(s.lastOkMonth).toBe('2026-12');
  });

  it('keeps the value and says so when the key is missing, without calling out', async () => {
    const u = await signedInUser();
    const id = await setup(u);
    let called = false;
    const f = (async () => ((called = true), new Response('{}'))) as unknown as typeof fetch;
    const r = await refreshHomeValue(env.DB, {}, u.userId, NOW, f);
    expect(r.outcome).toBe('failed');
    expect(called).toBe(false);
    expect(await balance(u, id)).toBe(30_000_000);
    expect((await hv(u)).calls).toEqual([]);
  });

  it('keeps the value on an error reply or junk, and counts the request', async () => {
    const u = await signedInUser();
    const id = await setup(u);
    expect((await refreshHomeValue(env.DB, key, u.userId, NOW, reply({}, 429))).outcome).toBe(
      'failed',
    );
    expect(
      (await refreshHomeValue(env.DB, key, u.userId, NOW, reply({ price: 'x' }))).outcome,
    ).toBe('failed');
    expect(await balance(u, id)).toBe(30_000_000);
    expect((await hv(u)).calls).toHaveLength(2);
  });

  it('holds a big swing until the owner says yes', async () => {
    const u = await signedInUser();
    const id = await setup(u);
    const r = await refreshHomeValue(env.DB, key, u.userId, NOW, reply({ price: 500_000 }));
    expect(r.outcome).toBe('held');
    expect(await balance(u, id)).toBe(30_000_000);
    const ok = await call('POST', '/me/home-value/held', {
      access: u.access,
      body: { accept: true },
    });
    expect(ok.status).toBe(200);
    expect(await balance(u, id)).toBe(50_000_000);
    expect((await hv(u)).held).toBeNull();
    const again = await call('POST', '/me/home-value/held', {
      access: u.access,
      body: { accept: true },
    });
    expect(again.status).toBe(409);
  });

  it('sends the joined address and the trimmed key', async () => {
    const u = await signedInUser();
    await setup(u);
    let url = '';
    let sent = '';
    const f = (async (input: string, init: RequestInit) => {
      url = input;
      sent = (init.headers as Record<string, string>)['X-Api-Key'] ?? '';
      return new Response(JSON.stringify({ price: 300_000 }));
    }) as unknown as typeof fetch;
    await refreshHomeValue(env.DB, { RENTCAST_API_KEY: ' abc123\n' }, u.userId, NOW, f);
    expect(new URL(url).searchParams.get('address')).toBe('1 Example St, Springfield, ST 00000');
    expect(sent).toBe('abc123');
  });

  it('says the key was rejected and does not spend the cap on it', async () => {
    const u = await signedInUser();
    const id = await setup(u);
    const r = await refreshHomeValue(env.DB, key, u.userId, NOW, reply({}, 401));
    expect(r.message).toMatch(/Key rejected.*RENTCAST_API_KEY/);
    expect(await balance(u, id)).toBe(30_000_000);
    expect((await hv(u)).calls).toEqual([]);
  });

  it('asks for the missing parts of the address without calling out', async () => {
    const u = await signedInUser();
    await setup(u);
    await call('PATCH', '/me/settings', { access: u.access, body: { homeValue: { zip: '' } } });
    const r = await refreshHomeValue(env.DB, key, u.userId, NOW, reply({ price: 1 }));
    expect(r.message).toMatch(/street, city, state and ZIP/);
    expect((await hv(u)).calls).toEqual([]);
  });

  it('stops at the monthly request cap', async () => {
    const u = await signedInUser();
    await setup(u);
    for (let i = 0; i < 50; i++) await refreshHomeValue(env.DB, key, u.userId, NOW, reply({}, 500));
    const r = await refreshHomeValue(env.DB, key, u.userId, NOW, reply({ price: 310_000 }));
    expect(r.message).toMatch(/limit/);
    expect((await hv(u)).calls).toHaveLength(50);
  });

  it('nightly asks on scheduled days only, once a day, and only when on', async () => {
    const u = await signedInUser();
    const id = await setup(u);
    let n = 0;
    const f = (async () => (
      n++,
      new Response(JSON.stringify({ price: 305_000 }))
    )) as unknown as typeof fetch;
    const env2 = { ...env, ...key } as never;
    await homeValueNightly(env.DB, env2, u.userId, NOW, f); // the 8th: not a scheduled day
    expect(n).toBe(0);
    const tenth = new Date('2026-12-10T09:30:00Z');
    await homeValueNightly(env.DB, env2, u.userId, tenth, f);
    await homeValueNightly(env.DB, env2, u.userId, tenth, f);
    expect(n).toBe(1);
    expect(await balance(u, id)).toBe(30_500_000);
    await call('PATCH', '/me/settings', { access: u.access, body: { homeValue: { auto: false } } });
    await homeValueNightly(
      env.DB,
      { ...env, ...key } as never,
      u.userId,
      new Date('2027-01-10T09:30:00Z'),
      f,
    );
    expect(n).toBe(1);
  });

  it('changing any part of the address drops a held value and keeps server-owned fields', async () => {
    const u = await signedInUser();
    await setup(u);
    await refreshHomeValue(env.DB, key, u.userId, NOW, reply({ price: 500_000 }));
    await call('PATCH', '/me/settings', {
      access: u.access,
      body: { homeValue: { city: 'Shelbyville' } },
    });
    const s = await hv(u);
    expect(s.held).toBeNull();
    expect(s.calls).toHaveLength(1);
  });
});
