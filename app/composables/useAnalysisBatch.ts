import type { TriggerRun } from '~/utils/user-runs-client'
import { trackStartedRun } from '~/composables/useUserRuns'

/** `unknown`: the run ended, but nobody can tell how, or it was cancelled. */
type Outcome = 'completed' | 'failed' | 'unknown'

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
    announce: (result: { completed: boolean; failure?: TriggerRun }) => void
  }
) {
  const { refresh: refreshRuns } = useUserRuns()
  const { onTaskCompleted, onTaskFailed } = useUserRunsState({ checkOutput: true })

  const isRequesting = ref(false)
  const batch = ref<string[]>([])
  const isRunning = computed(() => isRequesting.value || batch.value.length > 0)
  /** A run can end before the answer that names it as part of the batch. */
  const ended = new Map<string, { run: TriggerRun; outcome: Outcome }>()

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
    announceRuns(ids)
  }

  async function onEnd(run: TriggerRun, outcome: Outcome) {
    const isOfBatch = isRequesting.value || batch.value.includes(run.id)
    ended.set(run.id, { run, outcome })
    await refresh()
    if (isOfBatch) finishBatch()
    else announceRuns([run.id])
  }

  onTaskCompleted(taskIdentifier, (run) => onEnd(run, run.resultUnknown ? 'unknown' : 'completed'))
  onTaskFailed(
    taskIdentifier,
    (run) => onEnd(run, run.status === 'CANCELED' ? 'unknown' : 'failed'),
    { statuses: ['FAILED', 'TIMED_OUT', 'CANCELED'] }
  )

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
