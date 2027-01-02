import { useTranslate } from '@tolgee/vue'
import { journeyEventKind } from '#shared/journey-events'
import type { RecoveryContextItem } from '~/types/recovery-context'

/** The names of the choices in the form, by what was logged. */
const JOURNEY_LABEL_KEYS: Record<string, string> = {
  ILLNESS: 'recovery_context_option_illness_title',
  INJURY: 'recovery_context_option_injury_title',
  MUSCLE_PAIN: 'recovery_context_option_soreness_title',
  FATIGUE: 'recovery_context_option_fatigue_title',
  SLEEP: 'recovery_context_option_sleep_title',
  MOOD: 'recovery_context_option_mood_title',
  GI_DISTRESS: 'recovery_context_option_gi_title',
  CRAMPING: 'recovery_context_option_cramping_title',
  DIZZINESS: 'recovery_context_option_dizziness_title',
  HUNGER: 'recovery_context_option_hunger_title',
  NOTE: 'recovery_context_option_note_title'
}

const ORIGIN_KEYS: Record<string, string> = {
  imported_calendar: 'recovery_context_origin_calendar',
  imported_wellness: 'recovery_context_origin_wellness',
  manual: 'recovery_context_origin_manual'
}

/** What an athlete logged, by the name that the form gives it, or null for an unknown one. */
export function useJourneyEventName() {
  const { t } = useTranslate('dashboard')
  return (event: { category?: string | null; eventType?: string | null }) => {
    const kind = journeyEventKind({ category: event.category || '', eventType: event.eventType })
    const key = JOURNEY_LABEL_KEYS[kind]
    return key ? t.value(key) : null
  }
}

/** The server names check-ins and logged events in English; athletes see their own language. */
export function useRecoveryContextLabels() {
  const { t } = useTranslate('fitness')
  const { t: tEvent } = useTranslate('dashboard')
  const eventName = useJourneyEventName()

  function journeyLabel(item: RecoveryContextItem) {
    const eventType = item.metadata?.eventType as string | undefined
    const name = eventName({ category: item.category, eventType })
    return name ? `${name} ${item.severity}/10` : item.label
  }

  function originText(item: RecoveryContextItem) {
    // The label of a check-in says it already.
    if (item.kind === 'daily_checkin') return ''
    const key = ORIGIN_KEYS[item.originKey ?? '']
    return key ? tEvent.value(key) : item.origin
  }

  function descriptionText(item: RecoveryContextItem) {
    if (item.hasDefaultDescription) return null
    // The server puts an English word before the athlete's own note.
    const note = item.kind === 'daily_checkin' && item.userNotes
    return note && item.description?.endsWith(` • Notes: ${note}`)
      ? `${item.description.slice(0, -` • Notes: ${note}`.length)} • ${note}`
      : item.description
  }

  return (items: RecoveryContextItem[]) =>
    items.map((item) => ({
      ...item,
      label:
        item.kind === 'daily_checkin'
          ? t.value('recovery_source_daily_checkin')
          : item.kind === 'journey_event'
            ? journeyLabel(item)
            : item.label,
      description: descriptionText(item),
      origin: originText(item)
    }))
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
  const { dayKey, timezone } = useAthleteDay()

  const fetchPage = usePageFetch()
  const { data, pending, refresh, error } = usePageData<any[]>(
    () => `recovery-context:${unref(period)}`,
    () => fetchPage('/api/recovery-context', { query: { days: unref(period) } })
  )

  const withLabels = useRecoveryContextLabels()
  const items = computed(() => withLabels(data.value || []))

  const activeToday = computed(() => {
    const today = dayKey.value
    return (items.value as RecoveryContextItem[]).filter((item) => {
      const start = recoveryItemDay(item, timezone.value)
      const end = item.kind === 'journey_event' ? start : item.endAt.slice(0, 10)
      return start <= today && end >= today
    })
  })

  return {
    items,
    activeToday,
    pending,
    refresh,
    error
  }
}
