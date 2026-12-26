import { getStressScore, getStressScoreUnit } from '~~/shared/training-load'
import type { CalendarActivity } from '~/types/calendar'
import { getCalendarActivityDateKey } from '~/utils/calendar'
import { formatDistance } from '~/utils/metrics'

const MILESTONES = ['event', 'goal', 'threshold', 'pb']

const FUEL_STATE_KEYS: Record<number, string> = {
  1: 'page_fuel_state_eco',
  2: 'page_fuel_state_steady',
  3: 'page_fuel_state_performance'
}

export function isCalendarMilestone(activity: CalendarActivity) {
  return MILESTONES.includes(activity.source)
}

/** The day's own values hang on each of its entries, a day without any has a placeholder. */
export function getDayNutrition(activities: CalendarActivity[]) {
  return activities.find((activity) => activity.nutrition)?.nutrition || null
}

export function getDayWellness(activities: CalendarActivity[]) {
  return activities.find((activity) => activity.wellness)?.wellness || null
}

export function getDayFuelState(nutrition: any): number | null {
  const plan = nutrition?.fuelingPlan
  if (!plan) return null

  // The plan states the day's fuel state outright.
  const fromPlan = Number(plan.dailyTotals?.fuelState)
  if (Number.isFinite(fromPlan) && fromPlan >= 1) return fromPlan

  // Older plans only carried it inside the intra-workout window's description. Sessions that
  // need no in-session carbohydrate produce no such window, so this is a fallback, not the rule.
  const intraWindow = plan.windows?.find((w: any) => w.type === 'INTRA_WORKOUT')
  const match = /Fuel State ([123])/.exec(intraWindow?.description || '')
  return match ? Number(match[1]) : null
}

export function getFuelStateKey(state: number | null) {
  return state ? FUEL_STATE_KEYS[state] || null : null
}

/** How a calendar entry is put into words, the same in the month and in the opened day. */
export function useCalendarActivity(zone = useAthleteDay().timezone) {
  const userStore = useUserStore()
  const { formatDate, formatTime } = useFormat(zone)

  function durationText(activity: CalendarActivity): string {
    const seconds = activity.duration || activity.plannedDuration
    if (!seconds) return ''
    const minutes = Math.floor(seconds / 60)
    const hours = Math.floor(minutes / 60)
    if (!hours) return `${minutes}m`
    return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`
  }

  function distanceText(activity: CalendarActivity): string {
    const meters = activity.distance || activity.plannedDistance
    return meters ? formatDistance(meters, userStore.profile?.distanceUnits || 'Kilometers') : ''
  }

  function loadText(activity: CalendarActivity): string {
    const stress = getStressScore(activity) || activity.plannedTss
    // A load that comes from TRIMP alone keeps its own unit.
    const unit = getStressScoreUnit(activity) === 'TRIMP' ? 'TRIMP' : 'TSS'
    return stress ? `${Math.round(stress)} ${unit}` : ''
  }

  /** Planned sessions have a time of day only when the athlete or the plan set one. */
  function startText(activity: CalendarActivity): string {
    return activity.source === 'planned' && activity.startTime ? formatTime(activity.startTime) : ''
  }

  function startSortKey(activity: CalendarActivity): string {
    if (activity.startTime?.includes(':')) return activity.startTime.slice(0, 5)
    return formatDate(activity.date, 'HH:mm') || '12:00'
  }

  function isDone(activity: CalendarActivity) {
    return activity.source === 'completed' || activity.status === 'completed_plan'
  }

  function isMissedOrSkipped(activity: CalendarActivity) {
    return activity.status === 'missed' || activity.status === 'skipped'
  }

  /** Key in the `a11y` namespace. */
  function statusKey(activity: CalendarActivity) {
    if (activity.status === 'missed') return 'status_missed'
    if (activity.status === 'skipped') return 'status_skipped'
    if (activity.status === 'note') return null
    if (isDone(activity)) return 'status_completed'
    if (activity.source === 'planned') return 'status_planned'
    return null
  }

  return {
    durationText,
    distanceText,
    loadText,
    startText,
    startSortKey,
    isDone,
    isMissedOrSkipped,
    statusKey
  }
}

export function useCalendarListDates(zone?: Ref<string>) {
  const { timezone, getUserDateFromLocal, formatTime } = useFormat(zone)
  const { formatLocalizedDate } = useLocalizedDate()

  function getActivityTimestamp(activity: CalendarActivity) {
    if (activity.source !== 'completed') {
      const day = getCalendarActivityDateKey(activity, timezone.value)
      const time = (activity.source === 'planned' && activity.startTime) || '00:00'
      const local = getUserDateFromLocal(day, time)
      if (!isNaN(local.getTime())) return local.getTime()
    }

    return new Date(activity.date).getTime() || 0
  }

  function formatActivityDateForList(activity: CalendarActivity) {
    // Only completed workouts carry an instant. The grid receives milestones as calendar days.
    const completed = activity.source === 'completed'
    const label = formatLocalizedDate(activity.date, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: completed ? timezone.value : 'UTC',
      ...(completed ? ({ hour: 'numeric', minute: '2-digit' } as const) : {})
    })
    const time =
      activity.source === 'planned' && activity.startTime ? formatTime(activity.startTime) : ''
    return time ? label + ' ' + time : label
  }

  return { getActivityTimestamp, formatActivityDateForList }
}
