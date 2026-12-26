import type { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { formatDateUTC, getUserLocalDate, getUserTimezone } from '../date'
import { nutritionRepository } from '../repositories/nutritionRepository'
import { metabolicService } from '../services/metabolicService'
import { isNutritionTrackingEnabled } from './feature'

/** How many days from today on have their plans rebuilt when the athlete's settings change. */
export const FUELING_HORIZON_DAYS = 14

/** The next days, starting `offset` days from the given calendar day. */
export function upcomingFuelingDays(today: Date, offset = 0): Date[] {
  return Array.from({ length: FUELING_HORIZON_DAYS - offset }, (_, index) => {
    const day = new Date(today)
    day.setUTCDate(today.getUTCDate() + offset + index)
    return day
  })
}

/**
 * Recalculates the stored day targets of the given calendar days, from today on, after their
 * planned workouts changed. Only days that have a nutrition row hold targets that can go stale,
 * so no rows are created, and days locked by hand stay as they are. Never throws.
 */
export async function refreshStoredFuelingPlans(
  userId: string,
  dates: Array<Date | null | undefined>,
  action: string
) {
  try {
    if (dates.length === 0 || !(await isNutritionTrackingEnabled(userId))) return

    const today = formatDateUTC(getUserLocalDate(await getUserTimezone(userId)))
    const days = new Set(
      dates.flatMap((date) => (date ? [formatDateUTC(date)] : [])).filter((day) => day >= today)
    )
    if (days.size === 0) return

    const sorted = [...days].sort()
    const rows = await nutritionRepository.getForUser(userId, {
      startDate: new Date(`${sorted[0]}T00:00:00Z`),
      endDate: new Date(`${sorted[sorted.length - 1]}T00:00:00Z`)
    })

    for (const row of rows) {
      if (row.isManualLock || !days.has(formatDateUTC(row.date))) continue
      try {
        await metabolicService.calculateFuelingPlanForDate(userId, row.date, { persist: true })
      } catch (err) {
        console.error(`[${action}] Failed to refresh the fueling plan:`, err)
      }
    }
  } catch (err) {
    console.error(`[${action}] Failed to refresh the fueling plans:`, err)
  }
}

/** The days of the matching planned workouts, read before a delete. Never throws. */
export async function findPlannedWorkoutDates(
  where: Prisma.PlannedWorkoutWhereInput
): Promise<Date[]> {
  try {
    const rows = await prisma.plannedWorkout.findMany({ where, select: { date: true } })
    return rows.map((row) => row.date)
  } catch (err) {
    console.error('Failed to read the planned workout dates:', err)
    return []
  }
}
