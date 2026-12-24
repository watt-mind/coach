import { useTranslate } from '@tolgee/vue'
import type { RecoveryContextItem } from '~/types/recovery-context'

/** The server names daily check-ins in English; athletes see their own language. */
export function useRecoveryContextLabels() {
  const { t } = useTranslate('fitness')
  return (items: RecoveryContextItem[]) =>
    items.map((item) =>
      item.kind === 'daily_checkin'
        ? {
            ...item,
            label: t.value('recovery_source_daily_checkin'),
            // Without answers or a note the description only repeats the label.
            description: item.description === item.origin ? null : item.description,
            origin: ''
          }
        : item
    )
}

export function useRecoveryContext(period: Ref<string | number> | ComputedRef<string | number>) {
  const normalizedPeriod = computed(() => unref(period))
  const { getUserLocalDate } = useFormat()

  const { data, pending, refresh, error } = (useFetch as any)('/api/recovery-context', {
    query: computed(() => ({
      days: unref(period)
    })),
    default: () => []
  }) as any

  const withLabels = useRecoveryContextLabels()
  const items = computed(() => withLabels(data.value || []))

  const activeToday = computed(() => {
    const today = getUserLocalDate().toISOString().slice(0, 10)
    return (items.value as RecoveryContextItem[]).filter(
      (item) => item.startAt.slice(0, 10) <= today && item.endAt.slice(0, 10) >= today
    )
  })

  return {
    items,
    activeToday,
    pending,
    refresh,
    error
  }
}
