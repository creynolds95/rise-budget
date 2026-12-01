import type { LifeNote, MonthlyReport, ReportVotes } from '@rise/shared/report';
import type { DevicesResponse } from '@rise/shared/schemas';
import type {
  CashFlowReport,
  Category,
  CategoryGroup,
  MoneyFlowReport,
  RecurringSeries,
  Rule,
  SpendingReport,
  TagSummary,
  Transaction,
  TransactionTotals,
  UsageStatus,
  User,
} from '@rise/shared/schemas';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { api, get, outbox } from './api';
import { localToday } from './dates';
import type {
  AccountWithStaleness,
  CashToPaydayResponse,
  ManualCashEvent,
  NetWorthResponse,
  PatchedTransaction,
  PeriodResponse,
  SyncStatus,
  TransactionPage,
} from './types';

/** Slow-changing reads: every write that touches them invalidates (useInvalidateMoney), and each refetch costs D1 rows against the free daily cap. */
const SLOW = 5 * 60_000;

export const useMe = () =>
  useQuery({ queryKey: ['me'], queryFn: () => get<User>('/me'), staleTime: 5 * 60_000 });

/** T46: whether the nightly backup is actually running, for Settings. */
export const useBackupStatus = () =>
  useQuery({
    queryKey: ['backups'],
    queryFn: () =>
      get<{ latest: { date: string; bytes: number } | null; count: number }>('/export/backups'),
    staleTime: 60_000,
  });

/** The database meter in Settings: D1 rows read and written per UTC day. */
export const useUsage = () =>
  useQuery({
    queryKey: ['usage'],
    queryFn: () => get<UsageStatus>('/usage'),
    staleTime: 60_000,
  });

/** C17: passkeys and signed-in devices, for Settings > Security. */
export const useDevices = () =>
  useQuery({ queryKey: ['devices'], queryFn: () => get<DevicesResponse>('/devices') });

/** Today in the user's own timezone. */
export function useToday(): string {
  return localToday(useMe().data?.timezone);
}

export const useAccounts = () =>
  useQuery({
    queryKey: ['accounts'],
    queryFn: () => get<AccountWithStaleness[]>('/accounts'),
    staleTime: SLOW,
  });
export const useGroups = () =>
  useQuery({
    queryKey: ['groups'],
    queryFn: () => get<CategoryGroup[]>('/category-groups'),
    staleTime: SLOW,
  });
export const useCategories = () =>
  useQuery({
    queryKey: ['categories'],
    queryFn: () => get<Category[]>('/categories'),
    staleTime: SLOW,
  });
export const useRules = () =>
  useQuery({ queryKey: ['rules'], queryFn: () => get<Rule[]>('/rules'), staleTime: SLOW });
/**
 * `optional` marks a read a screen can do without (an extra row, a hint): if it can't load,
 * the screen still renders and OfflineBar must not call that "Couldn't load this screen".
 */
export const OPTIONAL_READ = { meta: { optional: true } } as const;

export const useRecurring = (optional = false) =>
  useQuery({
    queryKey: ['recurring'],
    queryFn: () => get<RecurringSeries[]>('/recurring'),
    staleTime: SLOW,
    ...(optional ? OPTIONAL_READ : {}),
  });
export const useSyncStatus = () =>
  useQuery({ queryKey: ['sync'], queryFn: () => get<SyncStatus>('/sync/status') });
export const useCashToPayday = (optional = false) =>
  useQuery({
    queryKey: ['cash-to-payday'],
    queryFn: () => get<CashToPaydayResponse>('/cash-to-payday'),
    ...(optional ? OPTIONAL_READ : {}),
  });
export const useManualCashEvents = () =>
  useQuery({
    queryKey: ['cash-to-payday', 'manual-events'],
    queryFn: () => get<ManualCashEvent[]>('/cash-to-payday/manual-events'),
  });

export const usePeriod = (id: string) =>
  useQuery({
    queryKey: ['period', id],
    queryFn: () => get<PeriodResponse>(`/periods/${id}`),
    placeholderData: keepPreviousData,
  });

/** T41: per-day spending for this and last month, and the last six months' totals. */
export const useSpendingReport = (month: string) =>
  useQuery({
    queryKey: ['reports', 'spending', month],
    queryFn: () => get<SpendingReport>(`/reports/spending?month=${month}`),
    placeholderData: keepPreviousData,
    staleTime: SLOW,
  });

/** Money flow: income → expense groups → categories, for `month` or `from` through `month`. */
export const useMoneyFlow = (month: string, from = month) =>
  useQuery({
    queryKey: ['reports', 'money-flow', month, from],
    queryFn: () =>
      get<MoneyFlowReport>(
        `/reports/money-flow?month=${month}${from === month ? '' : `&from=${from}`}`,
      ),
    placeholderData: keepPreviousData,
    staleTime: SLOW,
  });

/** Reports tab's Cash Flow "Bar" option: income vs. expense for the last six months. */
export const useCashFlowReport = (month: string) =>
  useQuery({
    queryKey: ['reports', 'cash-flow', month],
    queryFn: () => get<CashFlowReport>(`/reports/cash-flow?month=${month}`),
    placeholderData: keepPreviousData,
    staleTime: SLOW,
  });

export const useTransaction = (id: string) =>
  useQuery({ queryKey: ['txn', id], queryFn: () => get<Transaction>(`/transactions/${id}`) });

/** Query-string filters, exactly as `GET /transactions` takes them. */
export type TxnFilters = Partial<
  Record<
    | 'q'
    | 'account'
    | 'category'
    | 'tag'
    | 'period'
    | 'reviewState'
    | 'from'
    | 'to'
    | 'direction'
    | 'min'
    | 'max'
    | 'sort',
    string
  >
>;

export function useTransactions(f: TxnFilters, optional = false) {
  return useInfiniteQuery({
    ...(optional ? OPTIONAL_READ : {}),
    queryKey: ['txns', f],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(f)) if (v) qs.set(k, v);
      if (pageParam) qs.set('cursor', pageParam);
      return get<TransactionPage>(`/transactions?${qs}`);
    },
    getNextPageParam: (last) => last.nextCursor,
  });
}

/** Out, in and count for a filter; only asked for when the list is narrowed. */
export const useTxnTotals = (f: TxnFilters, enabled: boolean) =>
  useQuery({
    queryKey: ['txns', 'totals', f],
    queryFn: () => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(f)) if (v && k !== 'sort') qs.set(k, v);
      return get<TransactionTotals>(`/transactions/totals?${qs}`);
    },
    enabled,
    staleTime: SLOW,
    placeholderData: keepPreviousData,
  });

export const useTags = () =>
  useQuery({ queryKey: ['tags'], queryFn: () => get<TagSummary[]>('/tags'), staleTime: SLOW });

export const useNetWorth = (from: string, to: string) =>
  useQuery({
    queryKey: ['networth', from, to],
    queryFn: () => get<NetWorthResponse>(`/networth?from=${from}&to=${to}`),
    placeholderData: keepPreviousData,
  });

/** Anything touching money or transactions refreshes every view derived from them. */
export function useInvalidateMoney() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      [
        'period',
        'txns',
        'txn',
        'accounts',
        'recurring',
        'networth',
        'snapshots',
        'categories',
        'groups',
        'cash-to-payday',
        'reports',
        'category-history',
        'tags',
      ].map((k) => qc.invalidateQueries({ queryKey: [k] })),
    );
}

export function usePatchTransaction() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: ({
      id,
      ...body
    }: {
      id: string;
      categoryId?: string;
      notes?: string | null;
      reviewState?: 'reviewed' | 'needs_review';
      postedAt?: string;
      clearFlag?: true;
    }) => api<PatchedTransaction>('PATCH', `/transactions/${id}`, body),
    onSuccess: async (_, { id, ...body }) => {
      // This edit reached the server; an older offline edit to the same field must not
      // replay over it.
      await outbox.supersede('PATCH', `/transactions/${id}`, body);
      await invalidate();
    },
  });
}

/** The monthly report: figures always, a written summary once one has been generated. */
export interface MonthlyReportResponse {
  report: MonthlyReport;
  /** The deployment has an Anthropic key, so a summary can be written. */
  keySet: boolean;
  /** Gas prices need a free EIA key on the deployment. */
  gasKeySet: boolean;
  lifeNotes: LifeNote[];
}

export const useMonthlyReport = (month: string) =>
  useQuery({
    queryKey: ['reports', 'monthly', month],
    queryFn: () => get<MonthlyReportResponse>(`/reports/monthly?month=${month}`),
    placeholderData: keepPreviousData,
    staleTime: SLOW,
  });

/** Last month's report, when it has been written: what the Dashboard card is about. */
export const useReportReady = () =>
  useQuery({
    queryKey: ['reports', 'monthly', 'ready'],
    queryFn: () =>
      get<{ ready: { month: string; generatedAt: string; written: boolean } | null }>(
        '/reports/monthly/ready',
      ),
    staleTime: SLOW,
  });

export function useWriteMonthlySummary() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (month: string) => api('POST', '/reports/monthly/generate', { month }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reports', 'monthly'] }),
  });
}

export function useSetMonthlyReport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: {
      zip?: string;
      lifeNotes?: LifeNote[];
      profile?: string;
      priorities?: string;
      votes?: ReportVotes;
    }) => api('PATCH', '/me/settings', { monthlyReport: patch }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['reports', 'monthly'] }),
        qc.invalidateQueries({ queryKey: ['me'] }),
      ]),
  });
}
