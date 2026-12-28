import { GENERATION_FAILURE_STATUSES } from '~/utils/generation-outcome'
import { useTranslate } from '@tolgee/vue'
import type { TriggerRun } from '../utils/user-runs-client'

export function useScoreExplanationResults(handlers: {
  refresh: () => Promise<void>
  ready: () => void
  failed: (run: TriggerRun) => void
}) {
  const { t } = useTranslate('performance')
  const toast = useToast()
  const { onTaskCompleted, onTaskFailed } = useUserRunsState({ checkOutput: true })
  onTaskCompleted('generate-score-explanations', async (run) => {
    if (!run.resultUnknown) handlers.ready()
    await handlers.refresh()
  })
  onTaskFailed(
    'generate-score-explanations',
    async (run) => {
      if (run.output?.generated > 0) {
        toast.add({
          title: t.value('toast_insights_partial'),
          color: 'warning',
          icon: 'i-ph-warning-circle-bold'
        })
      } else {
        handlers.failed(run)
      }
      await handlers.refresh()
    },
    { statuses: GENERATION_FAILURE_STATUSES }
  )
}
