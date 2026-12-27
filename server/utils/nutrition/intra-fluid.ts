import { parseDateTimeInTimezone } from '../date'
import { nutritionRepository } from '../repositories/nutritionRepository'
import { metabolicService } from '../services/metabolicService'
import { getIntraWorkoutFluidTargetByNowMl } from './hydration'
import { getItemHydrationContributionMl } from './totals'

const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks'] as const

/** What is logged on a day. */
type LoggedDay = { date: Date; nutrition: Record<string, any> | null | undefined }

async function sessionWindowAt(userId: string, date: Date, at: Date) {
  const result = await metabolicService.calculateFuelingPlanForDate(userId, date, {
    persist: false
  })
  const windows: any[] = (result?.plan as any)?.windows || []
  return windows.find(
    (window) =>
      window.type === 'INTRA_WORKOUT' &&
      at >= new Date(window.startTime) &&
      at <= new Date(window.endTime)
  )
}

/**
 * All that was drunk during the session that `until` falls into, up to that moment, against what
 * the plan asks for by then. Null outside a session. A session that began the evening before is
 * planned with that day, and part of its drinks are logged there.
 */
export async function getIntraWorkoutFluidStatus(
  userId: string,
  day: LoggedDay,
  until: Date,
  timezone: string
) {
  const days = [day]
  let window = await sessionWindowAt(userId, day.date, until)
  if (!window) {
    const dayBefore = new Date(day.date)
    dayBefore.setUTCDate(dayBefore.getUTCDate() - 1)
    window = await sessionWindowAt(userId, dayBefore, until)
    if (!window) return null
    days.push({
      date: dayBefore,
      nutrition: await nutritionRepository.getByDate(userId, dayBefore)
    })
  }

  const start = new Date(window.startTime)
  const loggedMl = days
    .flatMap(({ date, nutrition }) =>
      MEALS.flatMap((meal) => (Array.isArray(nutrition?.[meal]) ? nutrition[meal] : []))
        // A total set for the whole day says nothing about when it was drunk
        .filter((item) => item && !item.setsHydrationTotal)
        .filter((item) => {
          const at = parseDateTimeInTimezone(item.logged_at || item.date, timezone, date)
          return at && at >= start && at <= until
        })
    )
    .reduce((sum, item) => sum + getItemHydrationContributionMl(item), 0)

  const elapsedHours = (until.getTime() - start.getTime()) / 3600000
  const targetByNowMl = getIntraWorkoutFluidTargetByNowMl(window, elapsedHours)
  return {
    targetByNowMl,
    loggedMl,
    completionPercent: targetByNowMl > 0 ? Math.round((loggedMl / targetByNowMl) * 100) : 100
  }
}
