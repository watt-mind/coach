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
 * workout structure, daily check-in) keeps the short default because someone is waiting on it.
 */
export const BACKGROUND_AI_RETRY = {
  maxAttempts: 3,
  minTimeoutInMs: 30_000,
  factor: 8,
  maxTimeoutInMs: 300_000,
  randomize: true
}

/**
 * Where a run is in its attempts: `ctx` in a Trigger.dev run function (the Redis worker passes the
 * same shape), the flat fields in a handler registered directly. Without it there is one attempt.
 */
export interface TaskAttemptContext {
  attemptNumber?: number
  maxAttempts?: number
  /** The worker died during an attempt and the queue started the job again, with the same number. */
  isRestart?: boolean
  ctx?: {
    attempt?: { number?: number; isRestart?: boolean }
    run?: { maxAttempts?: number; createdAt?: Date | string }
  }
}

/** ISO time at which the run was queued. The Redis worker and Trigger.dev know it. */
export function getRunCreatedAt(context?: TaskAttemptContext): string | undefined {
  const createdAt = context?.ctx?.run?.createdAt
  return createdAt && new Date(createdAt).toISOString()
}

/** Whether an earlier attempt of the same job may have left work behind. */
export function isRetryAttempt(context?: TaskAttemptContext): boolean {
  if (context?.ctx?.attempt?.isRestart ?? context?.isRestart) return true
  return (context?.ctx?.attempt?.number ?? context?.attemptNumber ?? 1) > 1
}

/** Whether the driver starts another attempt after this one fails with `error`. */
export function willRetryTask(error: unknown, context?: TaskAttemptContext): boolean {
  if (isAbortTaskError(error)) return false
  const attempt = context?.ctx?.attempt?.number ?? context?.attemptNumber ?? 1
  const maxAttempts = context?.ctx
    ? (context.ctx.run?.maxAttempts ?? BACKGROUND_AI_RETRY.maxAttempts)
    : (context?.maxAttempts ?? 1)
  return attempt < maxAttempts
}

/** Wait before the next attempt, calculated the way Trigger.dev does it. */
export function getRetryDelayMs(retry: TaskRetryPolicy, attemptsMade: number): number {
  const spread = retry.randomize ? 1 + Math.random() : 1
  const delay = spread * (retry.minTimeoutInMs ?? 1000) * (retry.factor ?? 2) ** (attemptsMade - 1)
  return Math.round(Math.min(retry.maxTimeoutInMs ?? 60_000, delay))
}

/**
 * Aborts the signal once a task has run for `maxDurationSec`, or when the task it runs in is
 * aborted. Waiting for a slot does not count.
 */
export async function runWithDeadline<T>(
  taskId: string,
  maxDurationSec: number,
  work: (signal: AbortSignal) => Promise<T>,
  parentSignal?: AbortSignal
): Promise<T> {
  const abortController = new AbortController()
  const timer =
    maxDurationSec > 0
      ? setTimeout(
          () =>
            abortController.abort(
              new DOMException(
                `Task ${taskId} exceeded its time limit of ${maxDurationSec}s`,
                'TimeoutError'
              )
            ),
          maxDurationSec * 1000
        )
      : undefined
  const { signal } = abortController
  try {
    return await work(parentSignal ? AbortSignal.any([parentSignal, signal]) : signal)
  } finally {
    clearTimeout(timer)
  }
}
