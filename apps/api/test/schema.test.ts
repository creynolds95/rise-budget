import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

// T3: every table from ARCHITECTURE §3 exists after migrations.
const TABLES = [
  'activity_event',
  'log_day',
  'monthly_report',
  'perf_hour',
  'slow_query',
  'user',
  'credential',
  'totp_secret',
  'recovery_code',
  'session',
  'account',
  'balance_snapshot',
  'category_group',
  'category',
  'period',
  'allocation',
  'reallocation',
  'txn',
  'split',
  'rule',
  'merchant_memory',
  'merchant_meta',
  'recurring_series',
  'deleted_txn',
  'sync_run',
  'import_batch',
  'audit_log',
  'idempotency',
  'period_aggregate',
  'surplus_suggestion',
  'usage_day',
  'usage_route',
  'tag',
  'txn_tag',
  'push_vapid',
  'push_subscription',
  'push_sent',
  'mcp_token',
  'invite',
  'sync_event',
  'balance_observation',
  'savings_assignment',
  'variable_bill',
  'txn_template',
];

const INDEXES = [
  'ix_activity_time',
  'ux_txn_source',
  'ux_txn_dedupe',
  'ix_txn_account_date',
  'ix_txn_review',
  'ix_txn_merchant',
  'ix_split_period_cat',
  // 0009 (C19)
  'ix_split_txn',
  'ix_audit_action',
  'ix_idempotency_created',
  'ix_sync_run_started',
  // 0013
  'ix_txn_user_date',
  // 0014
  'ix_surplus_suggestion_user',
  // 0041
  'ix_variable_bill_user',
  // 0042
  'ux_txn_template_key',
  // 0016
  'ix_txn_pair',
  // 0023
  'ix_txn_refund_of',
  // 0034
  'ix_invite_user',
  'ix_txn_feed',
  'ix_txn_csv_source',
  // 0025
  'ix_txn_open_pending',
  // 0027
  'ux_tag_name',
  'ix_txn_tag_tag',
  // 0036
  'ix_sync_event_time',
  'ix_sync_event_txn',
  'ix_balance_obs_time',
  // 0029
  'ux_push_subscription',
  // 0040
  'ux_savings_assignment_txn',
  'ix_savings_assignment_period',
  'ix_savings_assignment_category',
];

describe('migration 0001', () => {
  it('creates every table', async () => {
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations'",
    ).all<{ name: string }>();
    expect(results.map((r) => r.name).sort()).toEqual([...TABLES].sort());
  });

  it('creates every index', async () => {
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND (name LIKE 'ix_%' OR name LIKE 'ux_%')",
    ).all<{ name: string }>();
    expect(results.map((r) => r.name).sort()).toEqual([...INDEXES].sort());
  });

  it('stores money as INTEGER columns', async () => {
    const { results } = await env.DB.prepare(
      "SELECT name, type FROM pragma_table_info('txn') WHERE name = 'amount_cents'",
    ).all<{ type: string }>();
    expect(results[0]?.type).toBe('INTEGER');
  });
});
