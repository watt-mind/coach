import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'

/**
 * The athlete's local date (yyyy-MM-dd) of a page that stays open: checked every minute and when
 * the tab comes back.
 */
export function useLocalDay(onCheck?: () => void) {
  const { formatDateUTC, getUserLocalDate } = useFormat()
  const currentDay = () => formatDateUTC(getUserLocalDate(), 'yyyy-MM-dd')
  const day = ref(currentDay())

  function check() {
    day.value = currentDay()
    onCheck?.()
  }

  useIntervalFn(check, 60_000)
  watch(useDocumentVisibility(), (visibility) => {
    if (visibility === 'visible') check()
  })

  return { day, currentDay }
}
