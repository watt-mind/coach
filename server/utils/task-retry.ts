/** Retry rules shared by the Redis worker and the in-process task driver. */

/**
 * Trigger.dev fails a run at once for `AbortTaskRunError`. Every other driver that retries has to
 * check for it too. Matched by name, which also holds across bundled copies of the SDK.
 */
export function isAbortTaskError(error: unknown): boolean {
  return (error as { name?: unknown } | null | undefined)?.name === 'AbortTaskRunError'
}
