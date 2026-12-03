/**
 * Read-only diagnostic helper: prints account list, recent bill-like transactions and
 * whether they're flagged as transfers, and any 2026-10 allocations for a category
 * matching --name. Reused across incidents rather than a one-shot script per question.
 *   node --experimental-strip-types scripts/check-db.ts [--name Housing] [--remote]
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

// Worker name as CI wrote it into wrangler.toml (the first label of the host).
const workerName = /^name = "([^"]+)"/m.exec(readFileSync('wrangler.toml', 'utf8'))?.[1] ?? 'rise';

const { values } = parseArgs({
  options: {
    name: { type: 'string' },
    remote: { type: 'boolean', default: false },
    sync: { type: 'boolean', default: false },
    errors: { type: 'boolean', default: false },
    schema: { type: 'boolean', default: false },
  },
});
const scope = values.remote ? '--remote' : '--local';
const sql = (s: string) => `'${s.replace(/'/g, "''")}'`;

function query<T>(command: string): T[] {
  const out = execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', 'rise', scope, '--json', '--command', command],
    { encoding: 'utf8' },
  );
  const parsed = JSON.parse(out) as { results: T[] }[];
  return parsed[0]?.results ?? [];
}

if (values.errors) {
  // Invocation outcomes (ok / exceededCpu / exception…) from Workers analytics, last 6 hours.
  const gql = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${process.env['CLOUDFLARE_API_TOKEN']}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      query: `query($a: String!, $since: Time!, $until: Time!) { viewer { accounts(filter: {accountTag: $a}) {
        workersInvocationsAdaptive(limit: 100, filter: {scriptName: "${workerName}", datetime_geq: $since, datetime_leq: $until}) {
          sum { requests errors subrequests } quantiles { cpuTimeP50 cpuTimeP99 }
          dimensions { status datetimeHour }
        } } } }`,
      variables: {
        a: process.env['CLOUDFLARE_ACCOUNT_ID'],
        since: new Date(Date.now() - 6 * 3600_000).toISOString(),
        until: new Date().toISOString(),
      },
    }),
  });
  console.log('analytics status:', gql.status);
  console.log(JSON.stringify(await gql.json(), null, 1).slice(0, 6000));

  // Failed API requests from Workers Logs over the last few hours: method, path, status only.
  const account = process.env['CLOUDFLARE_ACCOUNT_ID'];
  const now = Date.now();
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/workers/observability/telemetry/query`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${process.env['CLOUDFLARE_API_TOKEN']}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        queryId: 'rise-errors',
        timeframe: { from: now - 6 * 3600_000, to: now },
        view: 'events',
        limit: 200,
        parameters: {
          filters: [{ key: '$metadata.service', operation: 'eq', type: 'string', value: 'rise' }],
        },
      }),
    },
  );
  const body = (await res.json()) as Record<string, unknown>;
  console.log('observability status:', res.status, 'top keys:', Object.keys(body));
  if (!res.ok || body['success'] === false) {
    console.log(JSON.stringify(body['errors'] ?? body).slice(0, 2000));
    process.exit(0);
  }
  const events =
    ((body['result'] as Record<string, unknown>)?.['events'] as Record<string, unknown>)?.[
      'events'
    ] ?? [];
  const rows = (events as Record<string, unknown>[]).map((e) => {
    const m = (e['$metadata'] ?? {}) as Record<string, unknown>;
    const w = (e['$workers'] ?? {}) as Record<string, unknown>;
    const ev = (w['event'] ?? {}) as Record<string, unknown>;
    const req = (ev['request'] ?? {}) as Record<string, unknown>;
    const resp = (ev['response'] ?? {}) as Record<string, unknown>;
    const path = (() => {
      try {
        return new URL(String(req['url'] ?? '')).pathname;
      } catch {
        return String(m['url'] ?? '');
      }
    })();
    return {
      t: new Date(Number(e['timestamp'] ?? 0)).toISOString(),
      method: req['method'] ?? null,
      path,
      status: resp['status'] ?? m['statusCode'] ?? null,
      outcome: w['outcome'] ?? null,
      level: m['level'] ?? null,
      error: m['error'] ?? null,
    };
  });
  const bad = rows.filter(
    (r) => Number(r.status) >= 400 || (r.outcome && r.outcome !== 'ok') || r.level === 'error',
  );
  console.log(`events: ${rows.length}, failing: ${bad.length}`);
  console.log(JSON.stringify(bad.slice(0, 80), null, 1));
  if (rows.length && !bad.length)
    console.log('sample event keys:', Object.keys(events[0] as object));
  process.exit(0);
}

if (values.schema) {
  // Schema and planner state only (names, no data), so it's safe in a public run log.
  console.log(
    'indexes:',
    JSON.stringify(
      query(
        `SELECT tbl_name, name FROM sqlite_master WHERE type = 'index' ORDER BY tbl_name, name`,
      ),
    ),
  );
  console.log('migrations:', JSON.stringify(query(`SELECT name FROM d1_migrations ORDER BY id`)));
  try {
    console.log('sqlite_stat1:', JSON.stringify(query(`SELECT tbl, idx, stat FROM sqlite_stat1`)));
  } catch {
    console.log('sqlite_stat1: none');
  }
  // The pre-#129 form, left to the planner, to see what production's SQLite picks for it.
  console.log(
    'split lookup plan, unpinned:',
    JSON.stringify(
      query(
        `EXPLAIN QUERY PLAN SELECT s.id FROM json_each('["a","b","c","d","e","f","g","h","i","j","k","l","m","n","o","p","q","r","s","t","u","v","w","x","y","z"]') j JOIN split s ON s.txn_id = j.value WHERE s.user_id = 'u' ORDER BY s.sort_order, s.id`,
      ),
    ),
  );
  console.log(
    'split lookup plan:',
    JSON.stringify(
      query(
        `EXPLAIN QUERY PLAN SELECT s.id FROM json_each('["a","b"]') j CROSS JOIN split s ON s.txn_id = j.value WHERE s.user_id = 'u'`,
      ),
    ),
  );
  console.log(
    'row counts:',
    JSON.stringify(
      query(
        `SELECT (SELECT COUNT(*) FROM txn) AS txn, (SELECT COUNT(*) FROM split) AS split,
           (SELECT COUNT(*) FROM balance_snapshot) AS snapshots, (SELECT COUNT(*) FROM audit_log) AS audit`,
      ),
    ),
  );
  process.exit(0);
}

if (values.sync) {
  // Sync health only: no names, descriptors or amounts, so it's safe in a public run log.
  const runs = query(
    `SELECT started_at, finished_at, status, accounts_touched, rows_inserted, rows_updated, error_json
     FROM sync_run ORDER BY started_at DESC LIMIT 30`,
  );
  console.log('sync runs:', JSON.stringify(runs, null, 1));
  const sources = query<{ started_at: string; source_json: string | null }>(
    `SELECT started_at, source_json FROM sync_run WHERE source_json IS NOT NULL
     ORDER BY started_at DESC LIMIT 3`,
  );
  for (const s of sources) {
    console.log(
      `what SimpleFIN sent at ${s.started_at}:`,
      JSON.stringify(JSON.parse(s.source_json ?? 'null'), null, 1),
    );
  }
  const accts = query(
    `SELECT a.kind, a.created_at, a.last_synced_at, a.archived_at,
       (SELECT COUNT(*) FROM txn t WHERE t.account_id = a.id) AS txns,
       (SELECT MAX(posted_at) FROM txn t WHERE t.account_id = a.id) AS last_posted,
       (SELECT MAX(created_at) FROM txn t WHERE t.account_id = a.id) AS last_inserted,
       (SELECT MAX(as_of) FROM balance_snapshot b WHERE b.account_id = a.id) AS last_balance
     FROM account a WHERE a.source = 'simplefin' ORDER BY a.kind, a.created_at`,
  );
  console.log('simplefin accounts:', JSON.stringify(accts, null, 1));
  process.exit(0);
}

if (values.name) {
  const groups = query<{ id: string; name: string }>(
    `SELECT id, name FROM category_group WHERE name = ${sql(values.name)}`,
  );
  console.log('category_group matches:', JSON.stringify(groups));
}

const accounts = query<{ name: string; kind: string; include_in_budget: number }>(
  `SELECT name, kind, include_in_budget FROM account ORDER BY kind, name`,
);
console.log('accounts:', JSON.stringify(accounts, null, 1));

const billLike = query<{
  merchant_normalized: string;
  posted_at: string;
  amount_cents: number;
  is_transfer: number;
  review_state: string;
}>(
  `SELECT merchant_normalized, posted_at, amount_cents, is_transfer, review_state
   FROM txn
   WHERE (merchant_normalized LIKE '%MORTGAGE%' OR merchant_normalized LIKE '%LOAN%'
     OR merchant_normalized LIKE '%STUDENT%' OR merchant_normalized LIKE '%PAYROLL%'
     OR merchant_normalized LIKE '%OASIS%')
   ORDER BY posted_at DESC LIMIT 40`,
);
console.log('bill/payroll-like txns:', JSON.stringify(billLike, null, 1));

const periods = query<{ id: string; status: string }>(`SELECT id, status FROM period ORDER BY id`);
console.log('periods:', JSON.stringify(periods, null, 1));

const allocations = query<{
  period_id: string;
  group_name: string;
  category_name: string;
  planned_cents: number;
}>(
  `SELECT a.period_id, g.name AS group_name, c.name AS category_name, a.planned_cents
   FROM allocation a
   JOIN category c ON c.id = a.category_id
   JOIN category_group g ON g.id = c.group_id
   WHERE a.period_id IN ('2026-09', '2026-10')
   ORDER BY a.period_id, g.name, c.name`,
);
console.log('Sept/Oct allocations:', JSON.stringify(allocations, null, 1));

const catFlags = query<{
  name: string;
  group_id: string;
  budgeted: number;
  archived_at: string | null;
  group_name: string;
  group_kind: string;
}>(
  `SELECT c.name, c.group_id, c.budgeted, c.archived_at, g.name AS group_name, g.kind AS group_kind
   FROM category c JOIN category_group g ON g.id = c.group_id
   WHERE g.name IN ('Housing', 'Auto & Transport', 'Bills & Utilities', 'Education', 'Financial',
     'Food & Dining', 'Gifts & Donations', 'Health & Wellness', 'Lifestyle', 'Subscriptions')`,
);
console.log('imported category flags:', JSON.stringify(catFlags, null, 1));
