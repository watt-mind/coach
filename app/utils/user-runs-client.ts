export interface TriggerRun {
  id: string
  taskIdentifier: string
  status: string
  startedAt: string
  finishedAt?: string
  output?: any
  error?: any
  isTest?: boolean
  tags?: string[]
  /** When this tab learned that the run had ended, if that was later than the end itself. */
  noticedAt?: number
  /** It has ended, but how is no longer stored: reload what it works on, announce nothing. */
  resultUnknown?: boolean
}

export const ACTIVE_STATUSES = [
  'EXECUTING',
  'QUEUED',
  'DEQUEUED',
  'WAITING',
  'WAITING_FOR_DEPLOY',
  'REATTEMPTING',
  'FROZEN',
  'PENDING_VERSION',
  'DELAYED'
]

export const COMPLETED_RUN_TTL_MS = 5 * 60 * 1000

export function runBelongsToUser(run: TriggerRun, userId: string | null): boolean {
  if (!userId) return false
  if (!Array.isArray(run.tags) || run.tags.length === 0) return true
  return run.tags.includes(`user:${userId}`)
}

export function pruneRunsForCurrentUser(
  runsList: TriggerRun[],
  userId: string | null,
  now = Date.now()
): TriggerRun[] {
  const endedAt = (run: TriggerRun) =>
    Math.max(new Date(run.finishedAt!).getTime(), run.noticedAt ?? 0)
  const mine = runsList.filter((run) => runBelongsToUser(run, userId))
  const active = mine.filter((run) => ACTIVE_STATUSES.includes(run.status))
  // Only the history is limited, by when a run ended: one that just ended is always kept.
  const ended = mine
    .filter(
      (run) =>
        !ACTIVE_STATUSES.includes(run.status) &&
        run.finishedAt &&
        now - endedAt(run) < COMPLETED_RUN_TTL_MS
    )
    .sort((a, b) => endedAt(b) - endedAt(a))
    .slice(0, 50)
  return [...active, ...ended].sort(
    (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
  )
}

export function mergeActiveRunsFromApi(
  existingRuns: TriggerRun[],
  apiRuns: TriggerRun[]
): TriggerRun[] {
  const mergedRunsMap = new Map<string, TriggerRun>()

  apiRuns.forEach((run) => {
    const existing = existingRuns.find((item) => item.id === run.id)

    if (existing) {
      const isLocalFinal = ['COMPLETED', 'FAILED', 'CANCELED', 'TIMED_OUT'].includes(
        existing.status
      )
      const isApiFinal = ['COMPLETED', 'FAILED', 'CANCELED', 'TIMED_OUT'].includes(run.status)

      if (isLocalFinal && !isApiFinal) {
        mergedRunsMap.set(run.id, { ...run, ...existing, status: existing.status })
      } else {
        mergedRunsMap.set(run.id, { ...existing, ...run })
      }
    } else {
      mergedRunsMap.set(run.id, run)
    }
  })

  // The server lists an ended run for a shorter time than it is kept here
  for (const run of existingRuns) {
    if (!mergedRunsMap.has(run.id) && !ACTIVE_STATUSES.includes(run.status)) {
      mergedRunsMap.set(run.id, run)
    }
  }

  return Array.from(mergedRunsMap.values())
}
