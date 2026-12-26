import { useTranslate } from '@tolgee/vue'
import { journeyEventKind } from '#shared/journey-events'
import type { RecoveryContextItem } from '~/types/recovery-context'

/** The names of the choices in the form, by what was logged. */
const JOURNEY_LABEL_KEYS: Record<string, string> = {
  ILLNESS: 'recovery_context_option_illness_title',
  MUSCLE_PAIN: 'recovery_context_option_injury_title',
  FATIGUE: 'recovery_context_option_fatigue_title',
  SLEEP: 'recovery_context_option_sleep_title',
  MOOD: 'recovery_context_option_mood_title',
  GI_DISTRESS: 'recovery_context_option_gi_title',
  CRAMPING: 'recovery_context_option_cramping_title',
  DIZZINESS: 'recovery_context_option_dizziness_title',
  HUNGER: 'recovery_context_option_hunger_title',
  NOTE: 'recovery_context_option_note_title'
}

/** The server names check-ins and logged events in English; athletes see their own language. */
export function useRecoveryContextLabels() {
  const { t } = useTranslate('fitness')
  const { t: tEvent } = useTranslate('dashboard')

  function journeyLabel(item: RecoveryContextItem) {
    const eventType = item.metadata?.eventType as string | undefined
    const key = JOURNEY_LABEL_KEYS[journeyEventKind({ category: item.category || '', eventType })]
    return key ? `${tEvent.value(key)} ${item.severity}/10` : item.label
  }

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
        : item.kind === 'journey_event'
          ? { ...item, label: journeyLabel(item) }
          : item
    )
}

/** The day an item belongs to: events have a time, everything else is stored as a calendar day. */
export function recoveryItemDay(
  item: Pick<RecoveryContextItem, 'kind' | 'startAt'>,
  timezone: string
) {
  return item.kind === 'journey_event'
    ? formatUserDate(item.startAt, timezone)
    : item.startAt.slice(0, 10)
}

export function useRecoveryContext(period: Ref<string | number> | ComputedRef<string | number>) {
  const normalizedPeriod = computed(() => unref(period))
  const { getUserLocalDate, timezone } = useFormat()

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
      (item) =>
        recoveryItemDay(item, timezone.value) <= today &&
        (item.kind === 'journey_event'
          ? recoveryItemDay(item, timezone.value)
          : item.endAt.slice(0, 10)) >= today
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
