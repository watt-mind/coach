import { formatDateUTC, getUserLocalDate } from '../date'
import { prisma } from '../db'
import { nutritionRepository } from '../repositories/nutritionRepository'
import { refreshStoredFuelingPlans } from './refresh-stored-fueling'

/** How far back a change of time zone is followed up. */
export const TIMEZONE_CHANGE_DAYS = 90

/**
 * Days are read from the instants of the completed workouts in the athlete's time zone, so a new
 * zone can move a workout to another day. Marks the nutrition analyses of the days that lose or
 * gain one as outdated and recalculates their stored targets. Starts no analysis. Never throws.
 */
export async function refreshDaysMovedByTimezone(
  userId: string,
  oldTimezone: string,
  newTimezone: string
) {
  try {
    const since = new Date()
    since.setUTCDate(since.getUTCDate() - TIMEZONE_CHANGE_DAYS)
    const workouts = await prisma.workout.findMany({
      where: { userId, isDuplicate: false, date: { gte: since } },
      select: { date: true }
    })
    const moved = new Map<string, Date>()
    for (const { date } of workouts) {
      const days = [oldTimezone, newTimezone].map((zone) => getUserLocalDate(zone, date))
      if (days[0]!.getTime() === days[1]!.getTime()) continue
      for (const day of days) moved.set(formatDateUTC(day), day)
    }
    if (moved.size === 0) return

    const sorted = [...moved.keys()].sort()
    const rows = await nutritionRepository.getForUser(userId, {
      startDate: moved.get(sorted[0]!)!,
      endDate: moved.get(sorted[sorted.length - 1]!)!
    })
    for (const row of rows) {
      if (!moved.has(formatDateUTC(row.date))) continue
      // An empty day can have gained a workout.
      await nutritionRepository.markAnalysisOutdated(row.id, [
        'COMPLETED',
        'PROCESSING',
        'SKIPPED_EMPTY'
      ])
    }

    await refreshStoredFuelingPlans(userId, [...moved.values()], 'TimezoneChange', {
      includePast: true,
      // A day near the limit can lie just before it in the old zone.
      pastDays: TIMEZONE_CHANGE_DAYS + 1
    })
  } catch (err) {
    console.error('[TimezoneChange] Failed to follow up on the new time zone:', err)
  }
}
