import { useDocumentVisibility } from '@vueuse/core'

/** Between 5 and 30 seconds apart, this follows an import for about 40 minutes. */
const MAX_POLLS = 90

/**
 * Moves the setup of a new athlete along while Today is open: follows the import, and starts the
 * first athlete profile as soon as there are workouts to describe.
 */
export function useSetupProgress(options: { onImported: () => unknown }) {
  const { status, activationComplete, refresh, startFirstInsight } = useOnboardingStatus()
  const coachingStore = useCoachingStore()
  const visibility = useDocumentVisibility()

  const isMoving = computed(
    () =>
      !activationComplete.value &&
      Boolean(status.value?.isImporting || status.value?.insightState === 'running')
  )

  let timer: ReturnType<typeof setTimeout> | undefined
  let polls = 0
  let isUnmounted = false

  function scheduleNext() {
    if (timer || isUnmounted || !isMoving.value || visibility.value === 'hidden') return
    if (polls >= MAX_POLLS) return
    timer = setTimeout(
      async () => {
        await refresh()
        timer = undefined
        scheduleNext()
      },
      Math.min(5000 + polls * 1000, 30_000)
    )
    polls += 1
  }

  watch([isMoving, visibility], scheduleNext, { immediate: true })

  watch(
    () => status.value?.isImporting,
    (isImporting, wasImporting) => {
      if (wasImporting && isImporting === false) options.onImported()
    }
  )

  let hasTried = false
  watch(
    () => status.value?.insightState,
    async (state) => {
      // Only the athlete's own visit starts it, so nobody pays for accounts that are never opened.
      if (state !== 'available' || hasTried || coachingStore.isCoachingMode) return
      hasTried = true
      try {
        await startFirstInsight()
      } catch (error) {
        // The card offers a button for it.
        console.warn('Could not start the first insight:', error)
      }
    },
    { immediate: true }
  )

  onUnmounted(() => {
    isUnmounted = true
    clearTimeout(timer)
  })
}
