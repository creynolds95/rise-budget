import { z } from 'zod';

export const AccountKind = z.enum(['depository', 'credit', 'loan', 'investment', 'other']);
export type AccountKind = z.infer<typeof AccountKind>;

/** Credit and loan balances are stored negative (SPEC §1.1) — what you owe, not what you have. */
export function isLiabilityKind(kind: AccountKind): boolean {
  return kind === 'credit' || kind === 'loan';
}

export const AccountSource = z.enum(['simplefin', 'manual']);
export type AccountSource = z.infer<typeof AccountSource>;

export const CategoryGroupKind = z.enum(['income', 'expense']);
export type CategoryGroupKind = z.infer<typeof CategoryGroupKind>;

export const RolloverPolicy = z.enum(['roll', 'return_to_pool']);
export type RolloverPolicy = z.infer<typeof RolloverPolicy>;

export const SpendShape = z.enum(['linear', 'fixed']);
export type SpendShape = z.infer<typeof SpendShape>;

export const ReviewState = z.enum(['needs_review', 'reviewed', 'dropped']);
/** Quiet flags on a charge (SPEC §8.1). */
export const ChargeFlag = z.enum(['duplicate', 'unusual', 'first_time']);
export type ChargeFlag = z.infer<typeof ChargeFlag>;
export type ReviewState = z.infer<typeof ReviewState>;

export const TxnSource = z.enum(['simplefin', 'ofx', 'csv', 'manual']);
export type TxnSource = z.infer<typeof TxnSource>;

export const RuleMatchField = z.enum(['descriptor', 'merchant']);
export type RuleMatchField = z.infer<typeof RuleMatchField>;
export const RuleMatchType = z.enum(['contains', 'equals', 'regex']);
export type RuleMatchType = z.infer<typeof RuleMatchType>;

export const RecurringCadence = z.enum(['weekly', 'biweekly', 'monthly', 'annual', 'semimonthly']);
export const RecurringStatus = z.enum(['active', 'broken', 'lapsed', 'ended']);

export const SyncRunStatus = z.enum(['running', 'ok', 'partial', 'failed']);
export const ImportFormat = z.enum(['csv', 'ofx', 'qfx']);
export const SnapshotSource = z.enum(['manual', 'sync']);

export const AppLock = z.enum(['off', 'immediate', '5m', '1h']);

/**
 * What a category or tag means at tax time. Rise only totals these for the year; it never
 * computes a deduction or a tax owed.
 */
export const TaxKind = z.enum([
  'income_1099',
  'income_other',
  'charity',
  'medical',
  'dependent_care',
  'education',
  'mortgage_interest',
  'property_tax',
  'business_expense',
]);
export type TaxKind = z.infer<typeof TaxKind>;
export type AppLock = z.infer<typeof AppLock>;

export const AuditAction = z.enum([
  'auth.login',
  'auth.login_failed',
  'auth.logout',
  'auth.passkey_added',
  'auth.passkey_removed',
  'auth.session_revoked',
  'auth.totp_enabled',
  'auth.recovery_generated',
  'auth.recovery_used',
  'auth.refresh_reuse_detected',
  'auth.invite_created',
  'auth.invite_revoked',
  'auth.invite_used',
  'period.closed',
  'period.recalculated',
  'category.deficit_forgiven',
  'savings.assigned',
  'savings.unassigned',
  'category.deleted_with_reassign',
  'rule.created',
  'rule.deleted',
  'account.linked',
  'account.unlinked',
  'data.exported',
  'import.monarch',
  'import.monarch.undone',
  'import.monarch.merged',
  'import.monarch.overlap_removed',
]);
export type AuditAction = z.infer<typeof AuditAction>;
