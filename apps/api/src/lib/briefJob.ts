import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import { getUser, type UserId } from '../db';
import type { Env } from '../env';
import { localToday } from './dates';
import { contextOptions, describeFailure, generateAndStoreDetailed } from './monthlyReport';

/**
 * "Run again" as a background job (SPEC §12.6). The model call can take minutes, longer than
 * Cloudflare keeps an owner's request open (100 s) or `ctx.waitUntil` keeps work alive after
 * the response (30 s), so the request only starts a Workflow instance and returns. The instance
 * runs the same generate-and-store as the cron does, retries once if it fails, and keeps its own
 * status, which the app polls. A failed run stores nothing, so the previous brief stays.
 */
export interface BriefJobParams {
  userId: UserId;
  month: string;
}

/** Instance ids carry the user, so a status read can refuse another user's job. */
export const briefJobId = (userId: string, month: string): string =>
  `brief-${userId}-${month}-${crypto.randomUUID().slice(0, 8)}`;
export const ownsBriefJob = (userId: string, id: string): boolean =>
  id.startsWith(`brief-${userId}-`);

/** Statuses that can still come good (a retry is pending counts as writing). */
export type BriefJobState = 'writing' | 'done' | 'failed';
export function briefJobState(status: string): BriefJobState {
  if (status === 'complete') return 'done';
  if (status === 'errored' || status === 'terminated') return 'failed';
  return 'writing';
}

/** Statuses the model will not fix by trying again (a bad key, a malformed request). */
const FINAL_HTTP = new Set([400, 401, 403, 404]);

/** One attempt. Throws with the owner-readable reason; the message never carries the key. */
export async function runBriefJob(env: Env, p: BriefJobParams): Promise<void> {
  const key = env.ANTHROPIC_API_KEY;
  if (!key) throw new NonRetryableError('No Anthropic API key is set (ANTHROPIC_API_KEY).');
  const user = await getUser(p.userId, env.DB);
  if (!user) throw new NonRetryableError('User not found.');
  const result = await generateAndStoreDetailed(
    p.userId,
    env.DB,
    key,
    p.month,
    localToday(user.timezone),
    user.settings.savings?.goals ?? [],
    fetch,
    contextOptions(user.settings, {
      eia: env.EIA_API_KEY,
      fred: env.FRED_API_KEY,
      bls: env.BLS_API_KEY,
      census: env.CENSUS_API_KEY,
    }),
  );
  if (result.ok) return;
  const msg = `The summary could not be written. ${describeFailure(result.failure)}`;
  if (result.failure.code === 'http' && FINAL_HTTP.has(result.failure.status ?? 0))
    throw new NonRetryableError(msg);
  throw new Error(msg);
}

export class BriefWorkflow extends WorkflowEntrypoint<Env, BriefJobParams> {
  override async run(event: WorkflowEvent<BriefJobParams>, step: WorkflowStep): Promise<void> {
    await step.do(
      'write brief',
      { retries: { limit: 1, delay: '20 seconds', backoff: 'constant' }, timeout: '10 minutes' },
      () => runBriefJob(this.env, event.payload),
    );
  }
}
