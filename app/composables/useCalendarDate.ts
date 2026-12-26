import { computed, type Ref } from 'vue'

function parseCalendarDate(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value ? date : null
}

/** Undated calendar entries follow the local day until the athlete chooses a date. */
export function useCalendarDate(localDay: Ref<Date>) {
  const route = useRoute()
  const router = useRouter()
  return computed({
    get: () => parseCalendarDate(route.query.date) ?? localDay.value,
    set(date: Date) {
      const key = date.toISOString().slice(0, 10)
      if (key === route.query.date) return
      void router.replace({ query: { ...route.query, date: key }, hash: route.hash })
    }
  })
}
