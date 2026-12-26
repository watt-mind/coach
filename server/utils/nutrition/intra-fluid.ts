import { parseDateTimeInTimezone } from '../date'
import { getIntraWorkoutFluidTargetByNowMl } from './hydration'
import { getItemHydrationContributionMl } from './totals'

const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks'] as const

/**
 * All that was drunk during the session that `until` falls into, up to that moment, against what
 * the plan asks for by then. Null outside a session.
 */
export function getIntraWorkoutFluidStatus(
  windows: any[] | null | undefined,
  day: Record<string, any>,
  until: Date,
  timezone: string,
  date: Date
) {
  const window = (windows || []).find(
    (candidate) =>
      candidate.type === 'INTRA_WORKOUT' &&
      until >= new Date(candidate.startTime) &&
      until <= new Date(candidate.endTime)
  )
  if (!window) return null

  const start = new Date(window.startTime)
  const loggedMl = MEALS.flatMap((meal) => (Array.isArray(day[meal]) ? day[meal] : []))
    // A total set for the whole day says nothing about when it was drunk
    .filter((item) => item && !item.setsHydrationTotal)
    .filter((item) => {
      const at = parseDateTimeInTimezone(item.logged_at || item.date, timezone, date)
      return at && at >= start && at <= until
    })
    .reduce((sum, item) => sum + getItemHydrationContributionMl(item), 0)

  const elapsedHours = (until.getTime() - start.getTime()) / 3600000
  const targetByNowMl = getIntraWorkoutFluidTargetByNowMl(window, elapsedHours)
  return {
    targetByNowMl,
    loggedMl,
    completionPercent: targetByNowMl > 0 ? Math.round((loggedMl / targetByNowMl) * 100) : 100
  }
}
