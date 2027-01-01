import { env } from 'cloudflare:workers';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { NonRetryableError } from 'cloudflare:workflows';
import { DebtPlan, RetirementPlan } from '@rise/shared/schemas';
import { getReportRow } from '../src/db';
import { briefJobId, briefJobState, ownsBriefJob, runBriefJob } from '../src/lib/briefJob';
import {
  computeReportData,
  generateAndStore,
  generateAndStoreDetailed,
  describeFailure,
  generateNarrative,
  runMonthlyReportCron,
} from '../src/lib/monthlyReport';
import { call, signedInUser } from './helpers/http';

// Every figure and name below is invented.

const NARRATIVE = {
  summary: 'A steady month.',
  chips: [{ text: 'Steady', tone: 'good' }],
  seasonal: '',
  movers: 'Groceries ran higher.',
  budget: '',
  yoy: '',
  benchmarks: 'Near average.',
  netWorth: 'Slightly up.',
  savings: '',
  goals: '',
  whatsNew: '',
  lookAhead: '',
  flags: [],
  followUp: '',
  lifeNote: '',
};

const modelReply = (text: string, extra: Record<string, unknown> = {}) =>
  new Response(
    JSON.stringify({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text }],
      usage: { input_tokens: 900, output_tokens: 300 },
      ...extra,
    }),
  );

/** A fetcher standing in for the market-data sources and the model. */
function fakeFetch(opts: { model?: (body: string) => Response } = {}) {
  const sent: string[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    if (url.includes('api.anthropic.com')) {
      sent.push(String(init?.body));
      return (opts.model ?? (() => modelReply(JSON.stringify(NARRATIVE))))(String(init?.body));
    }
    return new Response('no', { status: 500 });
  }) as unknown as typeof fetch;
  return { f, sent };
}

async function seed() {
  const u = await signedInUser();
  const api = (method: string, path: string, body?: unknown) =>
    call(method, path, { access: u.access, body });
  const inc = (await api('POST', '/category-groups', { name: 'Pay', kind: 'income' })).json;
  const life = (await api('POST', '/category-groups', { name: 'Life', kind: 'expense' })).json;
  const pay = (await api('POST', '/categories', { groupId: inc.id, name: 'Paycheck' })).json;
  const food = (await api('POST', '/categories', { groupId: life.id, name: 'Groceries' })).json;
  const rent = (await api('POST', '/categories', { groupId: life.id, name: 'Mortgage' })).json;
  const xfer = (
    await api('POST', '/categories', {
      groupId: life.id,
      name: 'Credit Card Payment',
      budgeted: false,
    })
  ).json;
  const bank = (await api('POST', '/accounts', { name: 'Checking', kind: 'depository' })).json;
  const add = (postedAt: string, amountCents: number, categoryId: string, descriptor = 'X') =>
    api('POST', '/transactions', {
      accountId: bank.id,
      postedAt,
      amountCents,
      descriptor,
      categoryId,
    });
  await add('2026-08-05', -300_000, pay.id);
  await add('2026-08-10', 40_000, food.id);
  await add('2026-09-02', -500_000, pay.id);
  await add('2026-09-03', 80_000, food.id, 'SECRET MERCHANT STORE 4411');
  await add('2026-09-04', 150_000, rent.id);
  await add('2026-09-20', 90_000, xfer.id);
  return { u, api };
}

describe('monthly report: figures without a key', () => {
  it('computes income, spending and movers, leaving transfers out', async () => {
    const { api } = await seed();
    const r = await api('GET', '/reports/monthly?month=2026-09');
    expect(r.status).toBe(200);
    expect(r.json.keySet).toBe(false);
    expect(r.json.report.narrative).toBeNull();
    const d = r.json.report.data;
    expect(d.cash).toMatchObject({
      incomeCents: 500_000,
      spentCents: 230_000,
      netCents: 270_000,
      prevIncomeCents: 300_000,
      prevSpentCents: 40_000,
      status: 'surplus',
    });
    expect(d.categories.map((c: { name: string }) => c.name)).toEqual(['Mortgage', 'Groceries']);
    expect(d.movers.up.map((c: { name: string }) => c.name)).toEqual(['Mortgage', 'Groceries']);
    expect(d.netWorth.contributionsTracked).toBe(false);
    expect(d.benchmarks.rows.map((x: { label: string }) => x.label)).toEqual([
      'Housing',
      'Groceries',
    ]);
  });

  it('rejects a bad month, and generate says why when no key is set', async () => {
    const { api } = await seed();
    expect((await api('GET', '/reports/monthly?month=nope')).status).toBe(400);
    const g = await api('POST', '/reports/monthly/generate', { month: '2026-09' });
    expect(g.status).toBe(409);
    expect(g.json.error.message).toMatch(/API key/);
  });
});

async function dataFor(u: { access: string }) {
  const r = await call('GET', '/reports/monthly?month=2026-09', { access: u.access });
  return r.json.report.data;
}

describe('monthly report: the model call', () => {
  it('sends aggregates only, stores the narrative, and the report then carries it', async () => {
    const { u, api } = await seed();
    const { f, sent } = fakeFetch();
    expect(await generateAndStore(u.userId, env.DB, 'k', '2026-09', '2026-10-02', [], f)).toBe(
      true,
    );
    expect(sent).toHaveLength(1);
    const body = JSON.parse(sent[0] as string);
    expect(body.model).toBe('claude-haiku-5-5');
    const prompt = body.messages[0].content as string;
    expect(prompt).toContain('Groceries');
    expect(prompt).not.toMatch(/SECRET MERCHANT|4411|Checking|@example\.com/);
    expect(body.output_config.format.type).toBe('json_schema');

    const row = await getReportRow(u.userId, env.DB, '2026-09');
    expect(row?.model).toBe('claude-haiku-5-5');
    const r = await api('GET', '/reports/monthly?month=2026-09');
    expect(r.json.report.narrative.summary).toBe('A steady month.');
    expect(r.json.report.generatedAt).not.toBeNull();
  });

  it('asks again when a sentence states a number it was not given, and keeps the cleaner answer', async () => {
    const { u } = await seed();
    const bad = { ...NARRATIVE, movers: 'Groceries ran higher. Up $98,765 in all.' };
    let n = 0;
    const { f, sent } = fakeFetch({
      model: () => modelReply(JSON.stringify(++n === 1 ? bad : NARRATIVE)),
    });
    expect(await generateNarrative('k', await dataFor(u), f)).toMatchObject({
      narrative: { movers: 'Groceries ran higher.' },
    });
    expect(sent).toHaveLength(2);
    // Two bad answers: the stray sentence is dropped, the rest stays, and it stops at two calls.
    const again = fakeFetch({ model: () => modelReply(JSON.stringify(bad)) });
    const r = await generateNarrative('k', await dataFor(u), again.f);
    expect(r?.narrative.movers).toBe('Groceries ran higher.');
    expect(again.sent).toHaveLength(2);
  });

  it.each([
    ['a failed request', () => new Response('x', { status: 401 })],
    ['a refusal', () => modelReply('', { stop_reason: 'refusal' })],
    ['running out of tokens', () => modelReply('{', { stop_reason: 'max_tokens' })],
    ['output that does not fit', () => modelReply(JSON.stringify({ summary: 5 }))],
    ['output that is not JSON', () => modelReply('hello')],
    ['no text block', () => new Response(JSON.stringify({ content: [] }))],
  ])('stores nothing after %s', async (_name, model) => {
    const { u } = await seed();
    const { f } = fakeFetch({ model });
    expect(await generateAndStore(u.userId, env.DB, 'k', '2026-09', '2026-10-02', [], f)).toBe(
      false,
    );
    expect(await getReportRow(u.userId, env.DB, '2026-09')).toBeNull();
  });

  it('keeps the answer that still has a top story over one the number check emptied', async () => {
    const answers = [
      { ...NARRATIVE, summary: 'Spending hit $999,999 this month.', movers: '' },
      { ...NARRATIVE, summary: 'A steady month.', movers: 'Rents were up $123,456.' },
    ];
    let i = 0;
    const { f } = fakeFetch({ model: () => modelReply(JSON.stringify(answers[i++])) });
    const { u } = await seed();
    const data = await computeReportData(u.userId, env.DB, '2026-09', '2026-10-02', [], null);
    const r = await generateNarrative('k', data, f);
    expect(i).toBe(2);
    expect(r?.narrative.summary).toBe('A steady month.');
    expect(r?.narrative.movers).toBe('');
  });

  it('stores the newsletter shape, checks every block, and sends the schema and calendar', async () => {
    const brief = {
      story: {
        title: 'A steady month',
        lead: 'A steady month, with little to report.',
        points: [
          { label: "What's the point?", text: 'Nothing changes your plan.' },
          { label: 'Zoom out:', text: 'Rents were up $123,456.' },
        ],
        aside: 'Like a quiet Sunday.',
      },
      saving: { title: 'Bad', lead: 'You saved $999,999.', points: [], aside: '' },
      spending: { title: '', lead: '', points: [], aside: '' },
      peers: { title: '', lead: '', points: [], aside: '' },
      prices: { title: '', lead: '', points: [], aside: '' },
      quickHits: [{ lead: 'Loans on track', text: 'Nothing to add.' }],
      calendar: [{ when: 'Oct 12', text: 'Columbus Day.' }],
      flags: [],
      followUp: '',
      peerGroup: '',
      lifeNote: '',
    };
    const { f, sent } = fakeFetch({ model: () => modelReply(JSON.stringify(brief)) });
    const { u } = await seed();
    const data = await computeReportData(u.userId, env.DB, '2026-09', '2026-10-02', [], null);
    const r = await generateNarrative('k', data, f);
    const n = r?.narrative;
    expect(n?.story.lead).toBe('A steady month, with little to report.');
    expect(n?.summary).toBe(n?.story.lead);
    expect(n?.story.points.map((p) => p.label)).toEqual(["What's the point?"]);
    expect(n?.saving.lead).toBe('');
    expect(n?.quickHits).toHaveLength(1);
    expect(n?.calendar[0]?.when).toBe('Oct 12');
    // The number check dropped something, so it asked again.
    expect(sent).toHaveLength(2);
    const body = JSON.parse(sent[0] as string);
    expect(body.output_config.format.schema.required).toContain('story');
    expect(body.messages[0].content).toContain('Columbus Day');
  });

  it('clips an over-long answer at a sentence end', async () => {
    const long = `${'A steady month. '.repeat(40)}`.trim();
    const { f } = fakeFetch({
      model: () => modelReply(JSON.stringify({ ...NARRATIVE, summary: long })),
    });
    const { u } = await seed();
    const data = await computeReportData(u.userId, env.DB, '2026-09', '2026-10-02', [], null);
    const r = await generateNarrative('k', data, f);
    expect(r?.narrative.summary.length).toBeLessThanOrEqual(640);
    expect(r?.narrative.summary.endsWith('.')).toBe(true);
  });

  it('names why a run failed, and a failed run keeps the previous brief', async () => {
    const { u } = await seed();
    const ok = fakeFetch().f;
    expect(
      await generateAndStoreDetailed(u.userId, env.DB, 'k', '2026-09', '2026-10-02', [], ok),
    ).toEqual({ ok: true });
    const before = await getReportRow(u.userId, env.DB, '2026-09');
    const run = (model: () => Response) =>
      generateAndStoreDetailed(
        u.userId,
        env.DB,
        'k',
        '2026-09',
        '2026-10-02',
        [],
        fakeFetch({ model }).f,
      );
    const cases: [() => Response, string, RegExp][] = [
      [
        () =>
          new Response('{"error":{"type":"authentication_error","message":"bad key"}}', {
            status: 401,
          }),
        'http',
        /API key was rejected \(401\)/,
      ],
      [
        () =>
          new Response('{"error":{"type":"invalid_request_error","message":"nope"}}', {
            status: 400,
          }),
        'http',
        /400: invalid_request_error: nope/,
      ],
      [() => modelReply('not json'), 'unreadable', /not valid JSON/],
      [
        () => modelReply(JSON.stringify({ story: 5 })),
        'unreadable',
        /did not fit the schema at "story"/,
      ],
      [
        () =>
          new Response(JSON.stringify({ stop_reason: 'max_tokens', content: [] }), { status: 200 }),
        'max_tokens',
        /ran out of room/,
      ],
      [
        () =>
          new Response(JSON.stringify({ stop_reason: 'refusal', content: [] }), { status: 200 }),
        'refusal',
        /declined/,
      ],
    ];
    for (const [model, code, msg] of cases) {
      const r = await run(model);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.failure.code).toBe(code);
        expect(describeFailure(r.failure)).toMatch(msg);
        expect(describeFailure(r.failure)).not.toContain('k"');
      }
    }
    expect(await getReportRow(u.userId, env.DB, '2026-09')).toEqual(before);
  });

  it('reports a timeout and a dropped connection distinctly', async () => {
    const { u } = await seed();
    const err = (name: string) =>
      (async () => {
        throw Object.assign(new Error('x'), { name });
      }) as unknown as typeof fetch;
    const t = await generateAndStoreDetailed(
      u.userId,
      env.DB,
      'k',
      '2026-09',
      '2026-10-02',
      [],
      err('TimeoutError'),
    );
    expect(t).toMatchObject({ ok: false, failure: { code: 'timeout' } });
    const n = await generateAndStoreDetailed(
      u.userId,
      env.DB,
      'k',
      '2026-09',
      '2026-10-02',
      [],
      err('Error'),
    );
    expect(n).toMatchObject({ ok: false, failure: { code: 'network' } });
  });

  it('reads the Debt and Retirement plans against month-end balances, without account names', async () => {
    const { u, api } = await seed();
    const loan = (
      await api('POST', '/accounts', { name: 'Zebra Mortgage Co', kind: 'loan', source: 'manual' })
    ).json;
    const k401 = (
      await api('POST', '/accounts', { name: 'Zebra 401k', kind: 'investment', source: 'manual' })
    ).json;
    for (const [id, bal] of [
      [loan.id, -30_000_000],
      [k401.id, 5_000_000],
    ] as const)
      await env.DB.prepare(
        `INSERT INTO balance_snapshot (id, user_id, account_id, as_of, balance_cents, source, created_at)
         VALUES (?1, ?2, ?3, '2026-09-30', ?4, 'manual', 'x')`,
      )
        .bind(crypto.randomUUID(), u.userId, id, bal)
        .run();
    const opts = {
      zip: '',
      lifeNotes: [],
      debtPlan: DebtPlan.parse({
        loans: [
          {
            accountId: loan.id,
            aprMilliPct: 6_000,
            paymentCents: 250_000,
            escrowCents: 30_000,
            dueDay: 1,
            group: 'mortgage',
            appliedThrough: '2026-09',
          },
        ],
      }),
      retirementPlan: RetirementPlan.parse({
        currentAge: 30,
        goalAge: 65,
        spendTargetCents: 400_000,
        contributions: [{ accountId: k401.id, monthlyCents: 100_000 }],
      }),
    };
    const data = await computeReportData(u.userId, env.DB, '2026-09', '2026-10-02', [], null, opts);
    expect(data.plans?.mortgage).toMatchObject({ pitiCents: 250_000, owedCents: 30_000_000 });
    expect(data.plans?.retirement).toMatchObject({ balanceCents: 5_000_000, yearsToGo: 35 });
    const { f, sent } = fakeFetch();
    await generateAndStore(u.userId, env.DB, 'k', '2026-09', '2026-10-02', [], f, opts);
    expect(sent[0]).toContain('pitiUsd');
    expect(sent[0]).not.toContain('Zebra');
  });

  it('survives the network failing outright', async () => {
    const { u } = await seed();
    const boom = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await generateAndStore(u.userId, env.DB, 'k', '2026-09', '2026-10-02', [], boom)).toBe(
      false,
    );
    const data = (await call('GET', '/reports/monthly?month=2026-09', { access: u.access })).json;
    expect(await generateNarrative('k', data.report.data, boom)).toBeNull();
  });
});

describe('monthly report: the monthly cron step', () => {
  const at = (iso: string) => new Date(`${iso}T16:00:00Z`);

  it('runs on the 1st only, and the retry only on the 2nd and 3rd', async () => {
    const { u } = await seed();
    const { f, sent } = fakeFetch();
    const run = (day: string, w: 'first' | 'retry') =>
      runMonthlyReportCron(u.userId, env.DB, 'k', [], at(day), w, f);
    expect(await run('2026-10-02', 'first')).toBe('skipped');
    expect(await run('2026-10-15', 'first')).toBe('skipped');
    expect(await run('2026-10-01', 'retry')).toBe('skipped');
    expect(await run('2026-10-04', 'retry')).toBe('skipped');
    expect(sent).toHaveLength(0);
    expect(await run('2026-10-01', 'first')).toBe('done');
    expect(await getReportRow(u.userId, env.DB, '2026-09')).not.toBeNull();
    expect(await run('2026-10-01', 'first')).toBe('skipped');
    expect(await run('2026-10-02', 'retry')).toBe('skipped');
    expect(sent).toHaveLength(1);
  });

  it('stores the figures alone with no key, so the report and its card still appear', async () => {
    const { u, api } = await seed();
    const { f, sent } = fakeFetch();
    expect(
      await runMonthlyReportCron(u.userId, env.DB, undefined, [], at('2026-10-01'), 'first', f),
    ).toBe('done');
    expect(sent).toHaveLength(0);
    const row = await getReportRow(u.userId, env.DB, '2026-09');
    expect(row?.model).toBe('none');
    const r = await api('GET', '/reports/monthly?month=2026-09');
    expect(r.json.report.narrative).toBeNull();
    expect(r.json.report.generatedAt).not.toBeNull();
  });

  it('retries a failed model call on night 2, and on night 3 keeps the figures alone', async () => {
    const { u } = await seed();
    let fail = true;
    const { f, sent } = fakeFetch({
      model: () =>
        fail ? new Response('x', { status: 500 }) : modelReply(JSON.stringify(NARRATIVE)),
    });
    const run = (day: string, w: 'first' | 'retry') =>
      runMonthlyReportCron(u.userId, env.DB, 'k', [], at(day), w, f);
    expect(await run('2026-10-01', 'first')).toBe('failed');
    expect(await getReportRow(u.userId, env.DB, '2026-09')).toBeNull();
    fail = false;
    expect(await run('2026-10-02', 'retry')).toBe('done');
    expect((await getReportRow(u.userId, env.DB, '2026-09'))?.model).toBe('claude-haiku-5-5');
    expect(await run('2026-10-03', 'retry')).toBe('skipped');
    expect(sent).toHaveLength(2);

    const second = await seed();
    fail = true;
    expect(
      await runMonthlyReportCron(second.u.userId, env.DB, 'k', [], at('2026-10-03'), 'retry', f),
    ).toBe('failed');
    expect((await getReportRow(second.u.userId, env.DB, '2026-09'))?.model).toBe('none');
  });

  it('flags drifted figures on night 3 without rewriting the report, once', async () => {
    const { u, api } = await seed();
    const { f } = fakeFetch();
    const cron = (day: string, w: 'first' | 'retry') =>
      runMonthlyReportCron(u.userId, env.DB, 'k', [], at(day), w, f);
    expect(await cron('2026-10-01', 'first')).toBe('done');
    const before = await getReportRow(u.userId, env.DB, '2026-09');
    // Nothing moved: night 3 leaves the row alone.
    await cron('2026-10-03', 'retry');
    expect(await getReportRow(u.userId, env.DB, '2026-09')).toEqual(before);
    // A late card purchase lands in September, but only $20: under the threshold, still nothing.
    const cats = (await api('GET', '/categories')).json as { id: string; name: string }[];
    const food = cats.find((c) => c.name === 'Groceries');
    const accts = (await api('GET', '/accounts')).json as { id: string }[];
    const late = (cents: number) =>
      api('POST', '/transactions', {
        accountId: accts[0]?.id,
        postedAt: '2026-09-29',
        amountCents: cents,
        descriptor: 'LATE POST',
        categoryId: food?.id,
      });
    await late(2_000);
    await cron('2026-10-03', 'retry');
    expect(await getReportRow(u.userId, env.DB, '2026-09')).toEqual(before);
    // Another $60 takes it past $50 in all.
    await late(6_000);
    await cron('2026-10-02', 'retry'); // not the 3rd: no check
    expect(await getReportRow(u.userId, env.DB, '2026-09')).toEqual(before);
    await cron('2026-10-03', 'retry');
    const after = await getReportRow(u.userId, env.DB, '2026-09');
    const data = JSON.parse(after?.data_json ?? '{}');
    expect(data.drift).toMatchObject({ spentCents: 8_000, incomeCents: 0 });
    // Only the flag was added: the figures, words and time are as they were.
    expect(data.cash).toEqual(JSON.parse(before?.data_json ?? '{}').cash);
    expect(after?.narrative_json).toBe(before?.narrative_json);
    expect(after?.generated_at).toBe(before?.generated_at);
    expect(after?.input_tokens).toBe(before?.input_tokens);
    // And the page can read it.
    const r = await api('GET', '/reports/monthly?month=2026-09');
    expect(r.json.report.data.drift.spentCents).toBe(8_000);
  });

  it('waits for a sync after the month ended, then writes', async () => {
    const { u } = await seed();
    const { f } = fakeFetch();
    const opts = { zip: '', lifeNotes: [], syncedSince: '2026-10-01T06:00:00Z' };
    const run = () =>
      runMonthlyReportCron(u.userId, env.DB, 'k', [], at('2026-10-01'), 'first', f, opts);
    expect(await run()).toBe('waiting');
    expect(await getReportRow(u.userId, env.DB, '2026-09')).toBeNull();
    // A sync from the night before does not count; one on the 1st does.
    await env.DB.prepare(
      "INSERT INTO sync_run (id, user_id, started_at, status) VALUES ('s1', ?1, '2026-09-30T23:00:00Z', 'ok')",
    )
      .bind(u.userId)
      .run();
    expect(await run()).toBe('waiting');
    await env.DB.prepare(
      "INSERT INTO sync_run (id, user_id, started_at, status) VALUES ('s2', ?1, '2026-10-01T13:15:00Z', 'ok')",
    )
      .bind(u.userId)
      .run();
    expect(await run()).toBe('done');
    expect(await run()).toBe('skipped');
  });

  it('rolls over the year: January writes December', async () => {
    const { u } = await seed();
    const { f } = fakeFetch();
    expect(
      await runMonthlyReportCron(u.userId, env.DB, 'k', [], at('2027-01-01'), 'first', f),
    ).toBe('done');
    expect(await getReportRow(u.userId, env.DB, '2026-12')).not.toBeNull();
  });
});

describe('monthly report: ready for the Dashboard card', () => {
  it('says nothing until last month is stored, then names it; off switch hides it', async () => {
    // Pin the clock mid-month: the route reads the owner's local date, so a real clock fails
    // for a few hours around the 1st, when UTC and local are in different months.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T18:00:00Z'));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { u, api } = await seed();
    const last = '2026-11';
    expect((await api('GET', '/reports/monthly/ready')).json).toEqual({ ready: null });
    await env.DB.prepare(
      "INSERT INTO monthly_report (user_id, period_id, generated_at, model, data_json, narrative_json) VALUES (?1, ?2, '2026-10-01T16:00:00Z', 'none', '{}', 'null')",
    )
      .bind(u.userId, last)
      .run();
    expect((await api('GET', '/reports/monthly/ready')).json.ready).toMatchObject({
      month: last,
      written: false,
    });
    await api('PATCH', '/me/settings', {
      alerts: {
        priceUp: true,
        doubleCharge: true,
        duplicate: true,
        unusual: true,
        firstTime: true,
        monthlyReport: false,
      },
    });
    expect((await api('GET', '/reports/monthly/ready')).json).toEqual({ ready: null });
  });
});

describe('monthly report: net worth bridge and goals', () => {
  it('splits the change by kind of account: investments, loans, savings, cash, other', async () => {
    const { u, api } = await seed();
    const mk = async (name: string, kind: string, a: number, b: number) => {
      const acct = (await api('POST', '/accounts', { name, kind, source: 'manual' })).json;
      await env.DB.prepare(
        `INSERT INTO balance_snapshot (id, user_id, account_id, as_of, balance_cents, source, created_at)
         VALUES (?1, ?2, ?3, '2026-08-31', ?4, 'manual', 'x'), (?5, ?2, ?3, '2026-09-30', ?6, 'manual', 'x')`,
      )
        .bind(crypto.randomUUID(), u.userId, acct.id, a, crypto.randomUUID(), b)
        .run();
      return acct;
    };
    const inv = await mk('Brokerage', 'investment', 1_000_000, 1_150_000);
    await mk('Loan', 'loan', -500_000, -490_000);
    await mk('Savings', 'depository', 200_000, 230_000);
    await api('POST', '/transactions', {
      accountId: inv.id,
      postedAt: '2026-09-15',
      amountCents: -50_000,
      descriptor: 'Deposit',
    });
    // Reinvested gains are the account's growth, not money the owner put in.
    await api('POST', '/transactions', {
      accountId: inv.id,
      postedAt: '2026-09-16',
      amountCents: -400_000,
      descriptor: 'Reinvest Capital Gains 403(b)',
    });
    const rep = (await api('GET', '/reports/monthly?month=2026-09')).json.report.data;
    const d = rep.netWorth;
    // Loan principal is a memo: the payments are in Spending, so Saved must not count them too.
    expect(rep.savings.debtPrincipalCents).toBe(10_000);
    expect(rep.savings.totalCents).toBe(rep.savings.savingsCents + rep.savings.retirementCents);
    // Savings is only the accounts the owner linked to a goal or follow rule: this one is not,
    // so its 30k sits in cash. Every account kind is covered, so nothing is left unexplained.
    expect(d.bridge).toEqual({
      contributionsCents: 50_000,
      marketCents: 100_000,
      debtPaydownCents: 10_000,
      savingsCents: 0,
      cashCents: 30_000,
      otherCents: 0,
    });
    expect(d.changeCents).toBe(190_000);
    expect(d.contributionsTracked).toBe(true);
    expect(d.investmentGrowthBp).toBe(1_000);
    expect(d.sp500Bp).toBeNull();
  });

  it('reports goal progress from the account balance at month end', async () => {
    const { u, api } = await seed();
    const acct = (
      await api('POST', '/accounts', { name: 'Fund', kind: 'depository', source: 'manual' })
    ).json;
    await env.DB.prepare(
      `INSERT INTO balance_snapshot (id, user_id, account_id, as_of, balance_cents, source, created_at)
       VALUES (?1, ?2, ?3, '2026-09-30', 250_000, 'manual', 'x')`,
    )
      .bind(crypto.randomUUID(), u.userId, acct.id)
      .run();
    await api('PATCH', '/me/settings', {
      savings: {
        goals: [
          {
            id: 'g1',
            name: 'Trip',
            accountId: acct.id,
            targetCents: 1_000_000,
            monthlyCents: 50_000,
            savedCents: null,
            kind: 'goal',
            months: 6,
            monthlyExpenseCents: 0,
          },
          {
            id: 'g2',
            name: 'Buffer',
            accountId: acct.id,
            targetCents: 0,
            monthlyCents: 0,
            savedCents: null,
            kind: 'emergency',
            months: 3,
            monthlyExpenseCents: 100_000,
          },
        ],
      },
    });
    const goals = (await api('GET', '/reports/monthly?month=2026-09')).json.report.data.goals;
    expect(goals).toHaveLength(2);
    expect(goals[0]).toMatchObject({
      name: 'Trip',
      savedCents: 125_000,
      targetCents: 1_000_000,
      pct: 12,
    });
    expect(goals[1]).toMatchObject({ name: 'Buffer', savedCents: 125_000, targetCents: 300_000 });
  });
});

describe('monthly report: weather, gas and notes from the owner', { timeout: 30_000 }, () => {
  const ZIP = '12345'; // invented
  const ctxFetch = (hits: string[]) =>
    (async (url: string) => {
      hits.push(url);
      if (url.includes('zippopotam'))
        return Response.json({
          places: [{ latitude: '10.5', longitude: '-20.5', 'state abbreviation': 'TX' }],
        });
      if (url.includes('open-meteo'))
        return Response.json({
          daily: {
            time: ['2025-09-10', '2026-08-10', '2026-09-10', '2026-09-11'],
            temperature_2m_max: [90, 95, 88, 86.4],
            temperature_2m_min: [70, 75, 66, 64],
          },
        });
      if (url.includes('api.eia.gov'))
        return Response.json({
          response: {
            data: [
              { period: '2025-09-08', value: '3.100' },
              { period: '2026-08-10', value: '3.450' },
              { period: '2026-09-07', value: '3.012' },
              { period: '2026-09-14', value: '3.200' },
            ],
          },
        });
      return new Response('no', { status: 500 });
    }) as unknown as typeof fetch;

  it('looks the ZIP up once when it is saved, and stores none when that fails', async () => {
    const { api } = await seed();
    const hits: string[] = [];
    vi.stubGlobal('fetch', ctxFetch(hits));
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const saved = await api('PATCH', '/me/settings', { monthlyReport: { zip: ZIP } });
    expect(saved.json.monthlyReport.place).toEqual({
      zip: ZIP,
      lat: '10.5',
      lon: '-20.5',
      state: 'TX',
    });
    expect(hits.filter((h) => h.includes('zippopotam'))).toHaveLength(1);
    // Saving something else leaves the place alone and makes no lookup.
    hits.length = 0;
    const other = await api('PATCH', '/me/settings', { monthlyReport: { profile: 'x' } });
    expect(other.json.monthlyReport.place).toMatchObject({ zip: ZIP });
    expect(hits).toHaveLength(0);
    // A client cannot plant coordinates, and clearing the ZIP clears the place.
    const forged = await api('PATCH', '/me/settings', {
      monthlyReport: { zip: '54321', place: { zip: '54321', lat: '9', lon: '9', state: 'NY' } },
    });
    expect(forged.json.monthlyReport.place.lat).toBe('10.5');
    const cleared = await api('PATCH', '/me/settings', { monthlyReport: { zip: '' } });
    expect(cleared.json.monthlyReport.place).toBeNull();
    // A dead lookup service saves the ZIP with no place; the report looks it up itself then.
    vi.stubGlobal(
      'fetch',
      (async () => new Response('no', { status: 500 })) as unknown as typeof fetch,
    );
    const dead = await api('PATCH', '/me/settings', { monthlyReport: { zip: ZIP } });
    expect(dead.json.monthlyReport).toMatchObject({ zip: ZIP, place: null });
  });

  it('stores the ZIP and kept notes as settings, and rejects a bad ZIP', async () => {
    const { u, api } = await seed();
    vi.stubGlobal('fetch', ctxFetch([]));
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    expect((await api('PATCH', '/me/settings', { monthlyReport: { zip: 'abc' } })).status).toBe(
      400,
    );
    const r = await api('PATCH', '/me/settings', {
      monthlyReport: {
        zip: ZIP,
        lifeNotes: [{ month: '2026-08', text: 'Income was up.', status: 'kept' }],
      },
    });
    expect(r.json.monthlyReport).toMatchObject({ zip: ZIP });
    expect(r.json.monthlyReport.lifeNotes).toHaveLength(1);
    const g = await call('GET', '/reports/monthly?month=2026-09', { access: u.access });
    expect(g.json).toMatchObject({ zip: ZIP, gasKeySet: false });
  });

  it('adds weather for the month, last month and last year, and gas by region', async () => {
    const { u } = await seed();
    const hits: string[] = [];
    const data = await computeReportData(
      u.userId,
      env.DB,
      '2026-09',
      '2026-10-02',
      [],
      ctxFetch(hits),
      { zip: ZIP, eiaKey: 'eia-key', lifeNotes: ['Income was up.'] },
    );
    expect(data.weather).toMatchObject({
      month: { avgHighF: 87, avgLowF: 65, maxF: 88, minF: 64, days: 2 },
      prev: { avgHighF: 95 },
      lastYear: { avgHighF: 90 },
    });
    expect(data.gas).toEqual({
      region: 'Gulf Coast',
      monthCents: 311,
      prevCents: 345,
      lastYearCents: 310,
    });
    expect(data.lifeNotes).toEqual(['Income was up.']);
    // Only the ZIP and its coordinates leave: no budget data in any outside request.
    expect(hits.some((h) => /Groceries|Mortgage|SECRET/i.test(h))).toBe(false);
    expect(hits.find((h) => h.includes('open-meteo'))).toContain('start_date=2025-09-01');
  });

  it('leaves weather and gas out with no ZIP, no key, or no answer', async () => {
    const { u } = await seed();
    const run = (zip: string, eiaKey: string | undefined, f: typeof fetch) =>
      computeReportData(u.userId, env.DB, '2026-09', '2026-10-02', [], f, {
        zip,
        eiaKey,
        lifeNotes: [],
      });
    const none = await run('', 'k', ctxFetch([]));
    expect([none.weather, none.gas]).toEqual([null, null]);
    const noKey = await run(ZIP, undefined, ctxFetch([]));
    expect(noKey.weather).not.toBeNull();
    expect(noKey.gas).toBeNull();
    const down = (async () => new Response('no', { status: 500 })) as unknown as typeof fetch;
    const dead = await run(ZIP, 'k', down);
    expect([dead.weather, dead.gas]).toEqual([null, null]);
  });

  // Each test seeds a user (slow on a busy CI runner) and some run twice: give them room.
  describe('outside data (FRED, BLS, Census)', { timeout: 20_000 }, () => {
    const signals: (AbortSignal | undefined)[] = [];
    const fredRows = (vals: Record<string, string>) => ({
      observations: Object.entries(vals).map(([date, value]) => ({ date, value })),
    });
    const blsSeries = (id: string, now: string, ago: string) => ({
      seriesID: id,
      data: [
        { year: '2026', period: 'M10', value: now },
        { year: '2025', period: 'M10', value: ago },
      ],
    });
    const outsideFetch = (
      hits: { url: string; body?: string }[],
      opts: { blsDown?: boolean; cexDown?: boolean } = {},
    ) =>
      (async (url: string, init?: { body?: string; signal?: AbortSignal }) => {
        hits.push({ url, ...(init?.body ? { body: init.body } : {}) });
        if (!url.includes('zippopotam') || init) signals.push(init?.signal);
        if (url.includes('zippopotam'))
          return Response.json({
            places: [{ latitude: '10.5', longitude: '-20.5', 'state abbreviation': 'TX' }],
          });
        if (url.includes('api.bls.gov')) {
          if (opts.blsDown) return new Response('no', { status: 500 });
          const ids = (JSON.parse(init?.body ?? '{}') as { seriesid: string[] }).seriesid;
          return Response.json({
            status: 'REQUEST_SUCCEEDED',
            Results: { series: ids.map((id) => blsSeries(id, '103', '100')) },
          });
        }
        if (url.includes('stlouisfed.org')) {
          const id = new URL(url).searchParams.get('series_id');
          if (id === 'PSAVERT')
            return Response.json(
              fredRows({ '2025-09-01': '4.6', '2026-09-01': '3.8', '2026-10-01': '4.1' }),
            );
          if (id === 'MORTGAGE30US')
            return Response.json(
              fredRows({ '2025-11-26': '6.8', '2026-11-19': '6.3', '2026-11-26': '6.23' }),
            );
          if (id?.startsWith('CUUR') || id === 'CPIAUCNS' || id === 'CPIENGNS')
            return Response.json(fredRows({ '2025-10-01': '200', '2026-10-01': '208' }));
          // Consumer Expenditure Survey annual means; the 0609 group has no dining figure.
          if (id?.startsWith('CXU')) {
            if (opts.cexDown || (id.includes('FOODAWAY') && id.includes('0609')))
              return new Response('no', { status: 404 });
            const base = id.includes('TOTALEXP') ? 70_000 : 12_000;
            const bump = Number(id.slice(-5, -1)) % 100;
            return Response.json(
              fredRows({
                '2023-01-01': String(base - 500),
                '2024-01-01': String(base + bump * 100),
              }),
            );
          }
          return new Response('no', { status: 500 });
        }
        if (url.includes('census.gov')) {
          if (url.includes('/2026/')) return new Response('no', { status: 404 });
          return Response.json([
            [
              'B19013_001E',
              'B19113_001E',
              'B11001_001E',
              'B11003_003E',
              'B11003_010E',
              'B11003_016E',
              'B25077_001E',
              'B25064_001E',
              'zip code tabulation area',
            ],
            ['85000', '98000', '1000', '200', '20', '60', '310000', '1450', '12345'],
          ]);
        }
        return new Response('no', { status: 500 });
      }) as unknown as typeof fetch;
    const run = async (
      o: Partial<Parameters<typeof computeReportData>[6]>,
      f: typeof fetch,
      userId?: string,
    ) => {
      const id = userId ?? (await seed()).u.userId;
      return computeReportData(id, env.DB, '2026-11', '2026-12-01', [], f, {
        zip: '12345',
        lifeNotes: [],
        ...o,
      });
    };

    it('reads FRED, BLS and Census as of the month and sends only ids, state and ZIP', async () => {
      const hits: { url: string; body?: string }[] = [];
      const data = await run(
        { fredKey: 'fred-k', blsKey: 'bls-k', censusKey: 'census-k' },
        outsideFetch(hits),
      );
      expect(data.outside?.savingsRate).toEqual({
        asOf: '2026-10-01',
        bp: 410,
        prevBp: 380,
        yearAgoBp: null,
      });
      expect(data.outside?.mortgage30).toMatchObject({
        asOf: '2026-11-26',
        bp: 623,
        yearAgoBp: 680,
      });
      expect(data.outside?.prices).toHaveLength(5);
      expect(data.outside?.prices[0]).toMatchObject({ yoyBp: 300, asOf: '2026-10-01' });
      expect(data.outside?.regionalPrices.map((p) => p.label)).toContain('South region: shelter');
      // Census steps back from an unpublished year to the latest one.
      expect(data.outside?.area).toMatchObject({
        year: 2025,
        medianHouseholdIncomeCents: 8_500_000,
        kidsShareBp: 2_800,
      });
      expect(hits.find((h) => h.url.includes('census.gov'))).toBeDefined();
      expect(hits.some((h) => /Groceries|Childcare|SECRET/i.test(h.url + (h.body ?? '')))).toBe(
        false,
      );
    });

    it('falls back to FRED prices when BLS fails, and leaves out what has no key', async () => {
      const { u } = await seed();
      const viaFred = await run(
        { fredKey: 'f', blsKey: 'b' },
        outsideFetch([], { blsDown: true }),
        u.userId,
      );
      expect(viaFred.outside?.prices).toHaveLength(5);
      expect(viaFred.outside?.regionalPrices).toEqual([]);
      expect(viaFred.outside?.area).toBeNull();
      const noKeys = await run({}, outsideFetch([]), u.userId);
      expect(noKeys.outside).toBeNull();
    });

    it('fails soft: dead sources leave outside empty and the report still computes', async () => {
      // Seeded once and given room: two seedings plus two runs used to brush the 5 s limit.
      const { u } = await seed();
      const keys = { fredKey: 'f', blsKey: 'b', censusKey: 'c' };
      const down = (async () => new Response('no', { status: 500 })) as unknown as typeof fetch;
      const d = await run(keys, down, u.userId);
      expect(d.outside).toBeNull();
      // Every source that was tried shows as missing, none as used.
      expect(d.sources.length).toBeGreaterThan(0);
      expect(
        d.sources
          .filter((s) => s.name.includes('FRED') || s.name.includes('Census'))
          .every((s) => !s.ok),
      ).toBe(true);
      const boom = (async () => {
        throw new Error('network');
      }) as unknown as typeof fetch;
      expect((await run(keys, boom, u.userId)).outside).toBeNull();
    }, 20_000);

    it('asks FRED for its own all-items and energy ids, never the BLS ones', async () => {
      const hits: { url: string; body?: string }[] = [];
      const data = await run({ fredKey: 'f', blsKey: 'b' }, outsideFetch(hits, { blsDown: true }));
      const ids = hits
        .filter((h) => h.url.includes('stlouisfed.org'))
        .map((h) => new URL(h.url).searchParams.get('series_id'));
      expect(ids).toContain('CPIAUCNS');
      expect(ids).toContain('CPIENGNS');
      expect(ids).not.toContain('CUUR0000SA0');
      expect(ids).not.toContain('CUUR0000SA0E');
      expect(data.outside?.prices.map((p) => p.label)).toEqual(
        expect.arrayContaining(['All consumer prices', 'Energy']),
      );
    });

    it('gives every outside call a deadline', async () => {
      await run({ fredKey: 'f', blsKey: 'b', censusKey: 'c' }, outsideFetch([]));
      expect(signals.length).toBeGreaterThan(5);
      expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
    });

    it('adds Consumer Expenditure Survey peers: household types plus the nearest income band', async () => {
      const hits: { url: string; body?: string }[] = [];
      const data = await run({ fredKey: 'f' }, outsideFetch(hits));
      const peers = data.outside?.peers ?? [];
      // No child-related categories were seeded, so the no-children household types are used.
      expect(peers.map((g) => g.name)).toEqual(
        expect.arrayContaining(['Married couple households', 'Single person and other households']),
      );
      expect(peers.filter((g) => g.kind === 'income')).toHaveLength(1);
      expect(peers[0]?.year).toBe(2024);
      expect(peers[0]?.housingCents).toBeGreaterThan(0);
      // Only series ids went out, and every peer series is a CXU one.
      const cxu = hits
        .filter((h) => h.url.includes('stlouisfed.org'))
        .map((h) => new URL(h.url).searchParams.get('series_id'))
        .filter((id) => id?.startsWith('CXU'));
      expect(cxu).toContain('CXUHOUSINGLB0602M');
      expect(cxu).toContain('CXUTOTALEXPLB0102M');
      expect(data.sources.find((s) => s.name.includes('Consumer Expenditure'))).toMatchObject({
        ok: true,
        asOf: '2024-01-01',
      });
    });

    it('leaves peers out, and says so, when the survey does not answer', async () => {
      const data = await run({ fredKey: 'f' }, outsideFetch([], { cexDown: true }));
      expect(data.outside?.peers ?? []).toEqual([]);
      expect(data.sources.find((s) => s.name.includes('Consumer Expenditure'))).toMatchObject({
        ok: false,
        asOf: null,
      });
    });

    it('uses the ZIP place saved earlier and does not look it up again', async () => {
      const { u } = await seed();
      const hits: { url: string; body?: string }[] = [];
      const data = await run(
        { place: { zip: '12345', lat: '1.5', lon: '2.5', state: 'TX' }, fredKey: 'f' },
        outsideFetch(hits),
        u.userId,
      );
      expect(hits.some((h) => h.url.includes('zippopotam'))).toBe(false);
      expect(hits.some((h) => h.url.includes('latitude=1.5'))).toBe(true);
      expect(data.sources.some((s) => s.name === 'ZIP lookup')).toBe(false);
      // A place saved for another ZIP is stale: it is looked up again.
      const other: { url: string; body?: string }[] = [];
      await run(
        { place: { zip: '99999', lat: '1', lon: '2', state: 'TX' } },
        outsideFetch(other),
        u.userId,
      );
      expect(other.some((h) => h.url.includes('zippopotam'))).toBe(true);
    }, 20_000);
  });

  it("carries the owner's words and last month's summary into the data", async () => {
    const { u } = await seed();
    await env.DB.prepare(
      "INSERT INTO monthly_report (user_id, period_id, generated_at, model, data_json, narrative_json) VALUES (?1, '2026-08', '2026-09-01T16:00:00Z', 'm', '{}', ?2)",
    )
      .bind(u.userId, JSON.stringify({ ...NARRATIVE, summary: 'Power was up in August.' }))
      .run();
    const data = await computeReportData(u.userId, env.DB, '2026-09', '2026-10-02', [], null, {
      zip: '',
      lifeNotes: [],
      profile: 'A small family.',
      priorities: 'Pay down loans.',
    });
    expect([data.profile, data.priorities, data.lastMonthSaid]).toEqual([
      'A small family.',
      'Pay down loans.',
      'Power was up in August.',
    ]);
    const none = await computeReportData(u.userId, env.DB, '2026-11', '2026-12-02', [], null);
    expect(none.lastMonthSaid).toBe('');
  });
  it("sends the owner's Settings words and notes to the model", async () => {
    const { u } = await seed();
    const { contextOptions } = await import('../src/lib/monthlyReport');
    const opts = contextOptions(
      {
        monthlyReport: {
          zip: '',
          place: '',
          lifeNotes: [{ month: '2026-08', text: 'Fixed the roof.', status: 'kept' }],
          profile: 'Two adults, one toddler.',
          priorities: 'Build the emergency fund.',
        },
        savings: undefined,
        follow: { rules: [] },
        retirement: undefined,
        debt: undefined,
      } as never,
      {},
    );
    const { f, sent } = fakeFetch();
    await generateAndStore(u.userId, env.DB, 'k', '2026-09', '2026-10-02', [], f, opts);
    const body = String(sent[0]);
    expect(body).toContain('Two adults, one toddler.');
    expect(body).toContain('Build the emergency fund.');
    expect(body).toContain('Fixed the roof.');
  });

  describe('follow-through', () => {
    const flagged = {
      ...NARRATIVE,
      summary: 'Dining out is up.',
      flags: ['Dining out rose three months running. Asked if intentional.'],
    };
    const store = (u: { userId: string }, month: string, n: unknown) =>
      env.DB.prepare(
        "INSERT INTO monthly_report (user_id, period_id, generated_at, model, data_json, narrative_json) VALUES (?1, ?2, '2026-09-01T16:00:00Z', 'm', '{}', ?3)",
      )
        .bind(u.userId, month, JSON.stringify(n))
        .run();

    it("feeds last month's flagged items to the model and keeps the follow-up line", async () => {
      const { u } = await seed();
      await store(u, '2026-08', flagged);
      const followUp = 'Dining out came back down.';
      const { f, sent } = fakeFetch({
        model: () => modelReply(JSON.stringify({ ...NARRATIVE, followUp })),
      });
      const data = await computeReportData(u.userId, env.DB, '2026-09', '2026-10-02', [], null);
      expect(data.lastMonthFlags).toEqual(flagged.flags);
      const r = await generateNarrative('k', data, f);
      expect(JSON.parse(sent[0] as string).messages[0].content).toContain('Dining out rose three');
      expect(r?.narrative.followUp).toBe(followUp);
    });

    it('skips the line when nothing was flagged, even if the model writes one', async () => {
      const { u } = await seed();
      await store(u, '2026-08', { ...NARRATIVE, flags: [] });
      const { f } = fakeFetch({
        model: () => modelReply(JSON.stringify({ ...NARRATIVE, followUp: 'Dining out fell.' })),
      });
      const data = await computeReportData(u.userId, env.DB, '2026-09', '2026-10-02', [], null);
      expect(data.lastMonthFlags).toEqual([]);
      expect((await generateNarrative('k', data, f))?.narrative.followUp).toBe('');
      // No stored report at all, and an older one without the new fields, also read as none.
      await store(u, '2026-07', { summary: 'Old.' });
      const old = await computeReportData(u.userId, env.DB, '2026-08', '2026-09-02', [], null);
      expect(old.lastMonthFlags).toEqual([]);
      const none = await computeReportData(u.userId, env.DB, '2026-11', '2026-12-02', [], null);
      expect(none.lastMonthFlags).toEqual([]);
    });

    it('drops a follow-up that states a number the model was not given', async () => {
      const { u } = await seed();
      await store(u, '2026-08', flagged);
      const { f } = fakeFetch({
        model: () =>
          modelReply(JSON.stringify({ ...NARRATIVE, followUp: 'Dining out fell by $98,765.' })),
      });
      const data = await computeReportData(u.userId, env.DB, '2026-09', '2026-10-02', [], null);
      expect((await generateNarrative('k', data, f))?.narrative.followUp).toBe('');
    });
  });

  describe('section thumbs', () => {
    it('stores one vote per section per month and shows them in review_activity', async () => {
      const { api } = await seed();
      const put = (votes: unknown) => api('PATCH', '/me/settings', { monthlyReport: { votes } });
      expect((await put({ '2026-09': { story: 'up', movers: 'down' } })).status).toBe(200);
      // A change replaces the vote; a section left out is cleared.
      await put({ '2026-09': { story: 'down' }, '2026-08': { story: 'up' } });
      const me = (await api('GET', '/me')).json;
      expect(me.settings.monthlyReport.votes).toEqual({
        '2026-09': { story: 'down' },
        '2026-08': { story: 'up' },
      });
      const rep = (await api('GET', '/diagnostics/activity?days=7')).json;
      expect(rep.briefFeedback.bySection).toEqual({ story: { up: 1, down: 1 } });
      expect(rep.briefFeedback.byMonth['2026-09']).toEqual({ story: 'down' });
      // Unknown sections and votes are refused.
      expect((await put({ '2026-09': { story: 'meh' } })).status).toBe(400);
      expect((await put({ '2026-09': { bogus: 'up' } })).status).toBe(400);
    }, 30_000);
  });
});

describe('monthly report: the January year in review', () => {
  const at = (iso: string) => new Date(`${iso}T16:00:00Z`);
  const YEAR_NARRATIVE = {
    summary: 'You paid down $1,200 of the loan this year.',
    netWorth: '',
    months: 'You also saved $99,999 in a month.',
    movers: '',
    loansRetirement: '',
    goals: '',
  };
  const replyFor = (body: string) =>
    body.includes('year-in-review')
      ? modelReply(JSON.stringify(YEAR_NARRATIVE))
      : modelReply(JSON.stringify(NARRATIVE));

  /** A year of invented months: pay and groceries every month, one loan that shrinks. */
  async function seedYear(months: number) {
    const { u, api } = await seed();
    const cats = (await api('GET', '/categories')).json as { id: string; name: string }[];
    const pay = cats.find((c) => c.name === 'Paycheck')?.id as string;
    const food = cats.find((c) => c.name === 'Groceries')?.id as string;
    const bank = (await api('GET', '/accounts')).json[0].id as string;
    for (let m = 1; m <= months; m++) {
      const mm = String(m).padStart(2, '0');
      await api('POST', '/transactions', {
        accountId: bank,
        postedAt: `2026-${mm}-05`,
        amountCents: -500_000,
        descriptor: 'Pay',
        categoryId: pay,
      });
      await api('POST', '/transactions', {
        accountId: bank,
        postedAt: `2026-${mm}-06`,
        amountCents: 100_000 + m * 5_000,
        descriptor: 'Food',
        categoryId: food,
      });
    }
    const loan = (await api('POST', '/accounts', { name: 'Loan', kind: 'loan', source: 'manual' }))
      .json;
    await env.DB.prepare(
      `INSERT INTO balance_snapshot (id, user_id, account_id, as_of, balance_cents, source, created_at)
       VALUES (?1, ?2, ?3, '2025-12-31', -1000000, 'manual', 'x'), (?4, ?2, ?3, '2026-12-31', -880000, 'manual', 'x')`,
    )
      .bind(crypto.randomUUID(), u.userId, loan.id, crypto.randomUUID())
      .run();
    return u;
  }

  it('adds the year to the December report, with lines held to the numbers it was given', async () => {
    const u = await seedYear(12);
    const { f, sent } = fakeFetch({ model: replyFor });
    expect(
      await runMonthlyReportCron(u.userId, env.DB, 'k', [], at('2027-01-01'), 'first', f),
    ).toBe('done');
    const row = await getReportRow(u.userId, env.DB, '2026-12');
    const data = JSON.parse(row?.data_json as string);
    expect(data.year.year).toBe(2026);
    expect(data.year.incomeCents).toBe(6_800_000);
    expect(data.year.loans).toEqual([
      { label: 'Other loans', paidCents: 120_000, owedCents: 880_000 },
    ]);
    const narrative = JSON.parse(row?.narrative_json as string);
    // The sentence with an invented figure is dropped; the grounded one stays.
    expect(narrative.year.summary).toBe('You paid down $1,200 of the loan this year.');
    expect(narrative.year.months).toBe('');
    expect(sent.some((b) => b.includes('year-in-review'))).toBe(true);
    // No merchant or account names reach the model.
    expect(sent.join()).not.toMatch(/Checking|Loan/);
  }, 60_000);

  it('is absent from every other month, and from a year with too few months', async () => {
    const u = await seedYear(2);
    const { f, sent } = fakeFetch({ model: replyFor });
    await runMonthlyReportCron(u.userId, env.DB, 'k', [], at('2027-01-01'), 'first', f);
    const row = await getReportRow(u.userId, env.DB, '2026-12');
    expect(JSON.parse(row?.data_json as string).year ?? null).toBeNull();
    expect(sent.some((b) => b.includes('year-in-review'))).toBe(false);
    await runMonthlyReportCron(u.userId, env.DB, 'k', [], at('2026-10-01'), 'first', f);
    expect(
      JSON.parse((await getReportRow(u.userId, env.DB, '2026-09'))?.data_json as string).year ??
        null,
    ).toBeNull();
  }, 60_000);

  it('keeps the monthly brief when the year call fails, and Run again retries it', async () => {
    const u = await seedYear(12);
    let fail = true;
    const { f } = fakeFetch({
      model: (b) =>
        b.includes('year-in-review') && fail ? new Response('no', { status: 500 }) : replyFor(b),
    });
    await runMonthlyReportCron(u.userId, env.DB, 'k', [], at('2027-01-01'), 'first', f);
    let row = await getReportRow(u.userId, env.DB, '2026-12');
    expect(JSON.parse(row?.data_json as string).year.incomeCents).toBe(6_800_000);
    expect(JSON.parse(row?.narrative_json as string).year ?? null).toBeNull();
    expect(JSON.parse(row?.narrative_json as string).summary).toBe('A steady month.');
    fail = false;
    expect(await generateAndStore(u.userId, env.DB, 'k', '2026-12', '2027-01-02', [], f)).toBe(
      true,
    );
    row = await getReportRow(u.userId, env.DB, '2026-12');
    expect(JSON.parse(row?.narrative_json as string).year.summary).toMatch(/\$1,200/);
  }, 60_000);
});

describe('monthly report: the background job behind Run again', { timeout: 30_000 }, () => {
  const withKey = { ...env, ANTHROPIC_API_KEY: 'k' };

  it('writes the brief and replaces the stored one', async () => {
    const { u } = await seed();
    const { f } = fakeFetch();
    vi.stubGlobal('fetch', f);
    onTestFinished(() => void vi.unstubAllGlobals());
    await runBriefJob(withKey, { userId: u.userId, month: '2026-09' });
    expect(await getReportRow(u.userId, env.DB, '2026-09')).not.toBeNull();
  });

  it('on failure says why and leaves the previous brief untouched', async () => {
    const { u } = await seed();
    const ok = fakeFetch();
    vi.stubGlobal('fetch', ok.f);
    onTestFinished(() => void vi.unstubAllGlobals());
    await runBriefJob(withKey, { userId: u.userId, month: '2026-09' });
    const before = await getReportRow(u.userId, env.DB, '2026-09');
    vi.stubGlobal('fetch', fakeFetch({ model: () => new Response('{}', { status: 429 }) }).f);
    await expect(runBriefJob(withKey, { userId: u.userId, month: '2026-09' })).rejects.toThrow(
      /rate limiting/,
    );
    expect(await getReportRow(u.userId, env.DB, '2026-09')).toEqual(before);
  });

  it('does not retry a rejected key, and needs a key at all', async () => {
    const { u } = await seed();
    vi.stubGlobal('fetch', fakeFetch({ model: () => new Response('{}', { status: 401 }) }).f);
    onTestFinished(() => void vi.unstubAllGlobals());
    const e = await runBriefJob(withKey, { userId: u.userId, month: '2026-09' }).catch(
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(NonRetryableError);
    await expect(runBriefJob(env, { userId: u.userId, month: '2026-09' })).rejects.toThrow(
      /API key/,
    );
  });

  it('maps workflow statuses, and a job id belongs to its user', () => {
    expect(['queued', 'running', 'waiting', 'paused'].map(briefJobState)).toEqual(
      Array(4).fill('writing'),
    );
    expect(briefJobState('complete')).toBe('done');
    expect(briefJobState('errored')).toBe('failed');
    const id = briefJobId('user-a', '2026-09');
    expect(ownsBriefJob('user-a', id)).toBe(true);
    expect(ownsBriefJob('user-b', id)).toBe(false);
  });
});
