import { onMounted, watch } from 'vue'
import { useComponentInterval } from './useComponentInterval'

/** Runs `sync` every 5 seconds while the subscription is PAST_DUE. */
export function usePastDuePolling(
  status: () => string | null | undefined,
  sync: () => Promise<void>
) {
  const interval = useComponentInterval()

  // Watched from onMounted, so server rendering never starts a timer that it cannot stop
  onMounted(() => {
    watch(
      status,
      (newStatus) => {
        if (newStatus === 'PAST_DUE') interval.start(() => void sync(), 5000)
        else interval.stop()
      },
      { immediate: true }
    )
  })
}
