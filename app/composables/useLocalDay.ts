import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'

/**
 * The athlete's local date (yyyy-MM-dd) of a page that stays open: checked every minute and when
 * the tab comes back.
 */
export function useLocalDay(onCheck?: () => void) {
  const { getUserLocalDate } = useFormat()
  const currentDay = () => getUserLocalDate().toISOString().slice(0, 10)
  const day = ref(currentDay())

  function check() {
    day.value = currentDay()
    onCheck?.()
  }

  useIntervalFn(check, 60_000)
  watch(useDocumentVisibility(), (visibility) => {
    if (visibility === 'visible') check()
  })

  // For what is derived from the day: also follows a timezone that arrives after the page.
  const today = computed(() => {
    void day.value
    return currentDay()
  })

  return { day, today, currentDay }
}
