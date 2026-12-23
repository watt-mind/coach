/** Retry rules shared by the Redis worker and the in-process task driver. */

/**
 * Trigger.dev fails a run at once for `AbortTaskRunError`. Every other driver that retries has to
 * check for it too. Matched by name, which also holds across bundled copies of the SDK.
 */
export function isAbortTaskError(error: unknown): boolean {
  return (error as { name?: unknown } | null | undefined)?.name === 'AbortTaskRunError'
}

export interface TaskRetryPolicy {
  maxAttempts?: number
  factor?: number
  minTimeoutInMs?: number
  maxTimeoutInMs?: number
  randomize?: boolean
}

/**
 * Retry schedule of background AI analysis (CW-607). The AI client already repeats a failing
 * request within seconds, so these later attempts are for an outage of a few minutes: they start
 * about 30-60s after the first failure and 4-5 minutes after the second. Interactive work (chat,
 * workout structure) keeps the short default because someone is waiting on it.
 */
export const BACKGROUND_AI_RETRY = {
  maxAttempts: 3,
  minTimeoutInMs: 30_000,
  factor: 8,
  maxTimeoutInMs: 300_000,
  randomize: true
}

/** Wait before the next attempt, calculated the way Trigger.dev does it. */
export function getRetryDelayMs(retry: TaskRetryPolicy, attemptsMade: number): number {
  const spread = retry.randomize ? 1 + Math.random() : 1
  const delay = spread * (retry.minTimeoutInMs ?? 1000) * (retry.factor ?? 2) ** (attemptsMade - 1)
  return Math.round(Math.min(retry.maxTimeoutInMs ?? 60_000, delay))
}
