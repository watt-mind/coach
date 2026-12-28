import { ACTIVE_STATUSES, type TriggerRun } from '~/utils/user-runs-client'
import { trackStartedRun } from '~/composables/useUserRuns'

/** `none`: the run was cancelled, or ended without anybody knowing how. */
type Outcome = 'completed' | 'failed' | 'skipped' | 'none'

/**
 * Follows the analyses that a bulk request starts. `isRunning` ends with the last of them, and only
 * then `announce` hears how they went. An analysis that was started elsewhere is announced alone.
 */
export function useAnalysisBatch(
  taskIdentifier: string,
  {
    refresh,
    announce
  }: {
    /** Reloads the records; called whenever an analysis ends, however it went. */
    refresh: () => Promise<unknown>
    /** `skipped`: every analysis of a batch had nothing to do. */
    announce: (result: { completed: boolean; failure?: TriggerRun; skipped?: boolean }) => void
  }
) {
  const { refresh: refreshRuns } = useUserRuns()
  const { runs, onTaskCompleted, onTaskFailed } = useUserRunsState({ checkOutput: true })

  const isRequesting = ref(false)
  const batch = ref<string[]>([])
  const isRunning = computed(() => isRequesting.value || batch.value.length > 0)
  /** A run can end before the answer that names it as part of the batch. */
  const ended = new Map<string, { run?: TriggerRun; outcome: Outcome }>()

  function announceRuns(ids: string[]) {
    const results = ids.map((id) => ended.get(id)!)
    const completed = results.some(({ outcome }) => outcome === 'completed')
    const failure = results.findLast(({ outcome }) => outcome === 'failed')?.run
    if (completed || failure) announce({ completed, failure })
  }

  function finishBatch() {
    const ids = batch.value
    if (ids.length === 0 || !ids.every((id) => ended.has(id))) return
    batch.value = []
    if (ids.every((id) => ended.get(id)!.outcome === 'skipped')) {
      announce({ completed: false, skipped: true })
    } else announceRuns(ids)
  }

  async function onEnd(id: string, outcome: Outcome, run?: TriggerRun) {
    const isOfBatch = isRequesting.value || batch.value.includes(id)
    ended.set(id, { run, outcome })
    await refresh()
    if (isOfBatch) finishBatch()
    else announceRuns([id])
  }

  onTaskCompleted(taskIdentifier, (run) =>
    onEnd(run.id, run.resultUnknown ? 'none' : run.output?.skipped ? 'skipped' : 'completed', run)
  )
  onTaskFailed(
    taskIdentifier,
    (run) => onEnd(run.id, run.status === 'CANCELED' ? 'none' : 'failed', run),
    { statuses: ['FAILED', 'TIMED_OUT', 'CANCELED'] }
  )

  function outcomeOf(run?: TriggerRun): Outcome {
    if (!run || run.resultUnknown || run.status === 'CANCELED') return 'none'
    if (run.output?.skipped) return 'skipped'
    return run.status === 'COMPLETED' && run.output?.success !== false ? 'completed' : 'failed'
  }

  // The listeners above miss a run that is gone from the list, one that crashed, and one that seems
  // to have ended before the page opened because the clock of this device is ahead.
  watch(runs, (current) => {
    for (const id of batch.value) {
      const run = current.find((entry) => entry.id === id)
      if (ended.has(id) || (run && ACTIVE_STATUSES.includes(run.status))) continue
      void onEnd(id, outcomeOf(run), run)
    }
  })

  /** Sends the request and follows the analyses it started. */
  async function start(request: () => Promise<any>) {
    isRequesting.value = true
    try {
      const response = await request()
      const ids: string[] = (response.results ?? []).flatMap((result: any) =>
        result.queued && result.jobId ? [result.jobId] : []
      )
      batch.value = [...new Set([...batch.value, ...ids])]
      for (const id of ids) if (!ended.has(id)) trackStartedRun(id, taskIdentifier)
      if (ids.length > 0) void refreshRuns()
      finishBatch()
      return response
    } finally {
      isRequesting.value = false
    }
  }

  return { isRunning, start }
}
