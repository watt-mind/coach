import { prisma } from '../db'
import { formatDateUTC, getUserLocalDate, getUserTimezone } from '../date'
import { isNutritionTrackingEnabled } from './feature'
import { refreshStoredFuelingPlans } from './refresh-stored-fueling'

/** What the day targets depend on, per planned workout and race from today on. Never throws. */
async function readCalendar(userId: string, action: string) {
  try {
    const today = getUserLocalDate(await getUserTimezone(userId))
    const where = { userId, date: { gte: today } }
    const [workouts, races] = await Promise.all([
      prisma.plannedWorkout.findMany({
        where,
        select: {
          id: true,
          date: true,
          startTime: true,
          type: true,
          category: true,
          durationSec: true,
          tss: true,
          workIntensity: true,
          completed: true,
          completionStatus: true
        }
      }),
      prisma.event.findMany({
        where,
        select: {
          id: true,
          date: true,
          endDate: true,
          startTime: true,
          type: true,
          subType: true,
          distance: true,
          expectedDuration: true
        }
      })
    ])
    return new Map(
      [...workouts, ...races].map((row) => [row.id, { date: row.date, key: JSON.stringify(row) }])
    )
  } catch (err) {
    console.error(`[${action}] Failed to read the calendar for the fueling update:`, err)
    return null
  }
}

/**
 * Runs an import of the calendar and then refreshes the stored targets of the days, from today on,
 * whose planned workouts or races it added, changed or removed. A caller that calculates a day
 * itself afterwards passes it as `calculatedLater`. The refresh never fails the import.
 */
export async function refreshFuelingAfterCalendarImport<T>(
  userId: string,
  action: string,
  runImport: () => Promise<T>,
  { calculatedLater }: { calculatedLater?: Date } = {}
): Promise<T> {
  const enabled = await isNutritionTrackingEnabled(userId).catch((error) => {
    console.error(`[${action}] Failed to check nutrition tracking:`, error)
    return true
  })
  if (!enabled) return runImport()

  const before = await readCalendar(userId, action)
  try {
    return await runImport()
  } finally {
    // Also after a failure: the next attempt finds the calendar as it is now and sees no change.
    const after = before && (await readCalendar(userId, action))
    if (before && after) {
      const changed = [
        ...[...before].filter(([id, row]) => after.get(id)?.key !== row.key),
        ...[...after].filter(([id, row]) => before.get(id)?.key !== row.key)
      ].map(([, row]) => new Date(`${formatDateUTC(row.date)}T00:00:00Z`))
      if (changed.length > 0) {
        await refreshStoredFuelingPlans(userId, changed, action, {
          alreadyCalculated: calculatedLater
        })
      }
    }
  }
}
