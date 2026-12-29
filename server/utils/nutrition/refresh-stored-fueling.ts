import type { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { formatDateUTC, getUserLocalDate, getUserTimezone } from '../date'
import { CARB_LOADING_DAYS } from '../nutrition-domain/carb-loading'
import { nutritionRepository } from '../repositories/nutritionRepository'
import { metabolicService } from '../services/metabolicService'
import { nutritionPlanService } from '../services/nutritionPlanService'
import { isNutritionTrackingEnabled } from './feature'

/** How many days from today on have their plans rebuilt when the athlete's settings change. */
export const FUELING_HORIZON_DAYS = 14

/** How many days back a completed workout that was imported or changed refreshes its day. */
const COMPLETED_REFRESH_DAYS = 30

function addDays(day: Date, days: number): Date {
  const result = new Date(day)
  result.setUTCDate(day.getUTCDate() + days)
  return result
}

/** The next days, starting `offset` days from the given calendar day. */
export function upcomingFuelingDays(today: Date, offset = 0): Date[] {
  return Array.from({ length: FUELING_HORIZON_DAYS - offset }, (_, index) =>
    addDays(today, offset + index)
  )
}

/** Groups sorted days, so that those which are read together lie within `FUELING_HORIZON_DAYS`. */
function splitIntoRanges(days: string[]): string[][] {
  const ranges: string[][] = []
  for (const day of days) {
    const range = ranges.at(-1)
    const end = range && addDays(new Date(`${range[0]}T00:00:00Z`), FUELING_HORIZON_DAYS)
    if (end && day < formatDateUTC(end)) range.push(day)
    else ranges.push([day])
  }
  return ranges
}

/** Plans the days in one pass, or one by one if that fails, so that one day can't stop the others. */
async function planDays(userId: string, days: string[], action: string) {
  const dates = days.map((day) => new Date(`${day}T00:00:00Z`))
  if (dates.length > 1) {
    try {
      await metabolicService.calculateFuelingPlansForRange(userId, dates[0]!, dates.at(-1)!, {
        persist: true,
        onlyDays: new Set(days)
      })
      return
    } catch (err) {
      console.error(`[${action}] Failed to refresh the fueling plans together:`, err)
    }
  }
  for (const date of dates) {
    try {
      await metabolicService.calculateFuelingPlanForDate(userId, date, { persist: true })
    } catch (err) {
      console.error(`[${action}] Failed to refresh the fueling plan:`, err)
    }
  }
}

/**
 * Recalculates the stored day targets of the given calendar days after their workouts changed, and
 * of the days before them that carry their carb loading. Only days that have a nutrition row hold
 * targets that can go stale, and days locked by hand stay as they are. With `createMissing` the
 * given days get a row: the mobile app reads the targets of a day from it.
 *
 * Days before today are left alone, unless `includePast` says that completed workouts changed:
 * then the given days of the last month (or `pastDays`) are refreshed too, and the ended days from
 * them on are closed again. Never throws.
 */
export async function refreshStoredFuelingPlans(
  userId: string,
  dates: Array<Date | null | undefined>,
  action: string,
  {
    includePast = false,
    createMissing = false,
    alreadyCalculated,
    pastDays = COMPLETED_REFRESH_DAYS
  }: {
    includePast?: boolean
    createMissing?: boolean
    alreadyCalculated?: Date
    pastDays?: number
  } = {}
) {
  await planChangedDays(userId, dates, action, {
    includePast,
    createMissing,
    alreadyCalculated,
    pastDays
  })
  if (includePast) {
    await recloseChangedDays(
      userId,
      dates.flatMap((date) => (date ? [date] : [])),
      action
    )
  }
}

async function planChangedDays(
  userId: string,
  dates: Array<Date | null | undefined>,
  action: string,
  {
    includePast,
    createMissing,
    alreadyCalculated,
    pastDays
  }: {
    includePast: boolean
    createMissing: boolean
    alreadyCalculated?: Date
    pastDays: number
  }
) {
  try {
    if (dates.length === 0 || !(await isNutritionTrackingEnabled(userId))) return

    const todayDate = getUserLocalDate(await getUserTimezone(userId))
    const today = formatDateUTC(todayDate)
    const firstDay = includePast ? formatDateUTC(addDays(todayDate, -pastDays)) : today
    const changedDays = dates.flatMap((date) => (date ? [date] : []))
    const loadingDays = changedDays.flatMap((date) =>
      Array.from({ length: CARB_LOADING_DAYS }, (_, index) => addDays(date, -index - 1))
    )
    const days = new Set([
      ...changedDays.map((day) => formatDateUTC(day)).filter((day) => day >= firstDay),
      ...loadingDays.map((day) => formatDateUTC(day)).filter((day) => day >= today)
    ])
    if (alreadyCalculated) days.delete(formatDateUTC(alreadyCalculated))
    if (days.size === 0) return

    const sorted = [...days].sort()
    const rows = await nutritionRepository.getForUser(userId, {
      startDate: new Date(`${sorted[0]}T00:00:00Z`),
      endDate: new Date(`${sorted[sorted.length - 1]}T00:00:00Z`)
    })

    const storedDays = new Set(rows.map((row) => formatDateUTC(row.date)))
    if (createMissing) {
      for (const day of changedDays.map((date) => formatDateUTC(date))) {
        if (days.has(day)) storedDays.add(day)
      }
    }
    const lockedDays = new Set(
      rows.filter((row) => row.isManualLock).map((row) => formatDateUTC(row.date))
    )

    const daysToPlan = sorted.filter((day) => storedDays.has(day) && !lockedDays.has(day))
    for (const range of splitIntoRanges(daysToPlan)) await planDays(userId, range, action)

    // The weekly meal plan also covers days without stored targets
    await nutritionPlanService.refreshPlannedDays(
      userId,
      sorted.filter((day) => !storedDays.has(day))
    )
  } catch (err) {
    console.error(`[${action}] Failed to refresh the fueling plans:`, err)
  }
}

/**
 * A recorded or marked session counts on a day that is over, so the ending of that day and of the
 * ones after it changes with it. Never throws.
 */
async function recloseChangedDays(userId: string, days: Date[], action: string) {
  try {
    if (days.length === 0 || !(await isNutritionTrackingEnabled(userId))) return
    await metabolicService.recloseDays(userId, days)
  } catch (err) {
    console.error(`[${action}] Failed to close ended days again:`, err)
  }
}

/** The completed workouts of the last month with all that the targets of their day depend on. */
async function readCompletedWorkouts(userId: string, action: string) {
  try {
    const rows = await prisma.workout.findMany({
      where: {
        userId,
        isDuplicate: false,
        date: { gte: addDays(new Date(), -COMPLETED_REFRESH_DAYS - 1) }
      },
      select: {
        id: true,
        date: true,
        type: true,
        durationSec: true,
        intensity: true,
        tss: true,
        calories: true,
        kilojoules: true,
        avgTemp: true,
        plannedWorkoutId: true
      }
    })
    return new Map(rows.map((row) => [row.id, { date: row.date, key: JSON.stringify(row) }]))
  } catch (err) {
    console.error(`[${action}] Failed to read the completed workouts:`, err)
    return null
  }
}

/**
 * Runs an import and then refreshes the stored targets of the days whose completed workouts it
 * added, changed or removed. The refresh never fails the import. A caller that calculates a day
 * itself afterwards passes it as `calculatedLater`.
 */
export async function refreshFuelingAfterImport<T>(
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
  const before = await readCompletedWorkouts(userId, action)
  try {
    return await runImport()
  } finally {
    // An import that failed halfway has already saved some workouts
    const after = before && (await readCompletedWorkouts(userId, action))
    if (before && after) {
      const changed = [
        ...[...before].filter(([id, row]) => after.get(id)?.key !== row.key),
        ...[...after].filter(([id, row]) => before.get(id)?.key !== row.key)
      ].map(([, row]) => row.date)
      if (changed.length > 0) {
        await refreshCompletedDays(userId, changed, action, calculatedLater)
      }
    }
  }
}

/**
 * `refreshStoredFuelingPlans` for the local days of completed workouts, which also closes the ended
 * days from the earliest of them on again. Never throws.
 */
export async function refreshCompletedDays(
  userId: string,
  instants: Date[],
  action: string,
  alreadyCalculated?: Date
) {
  try {
    const timezone = await getUserTimezone(userId)
    const days = instants.map((instant) => getUserLocalDate(timezone, instant))
    await refreshStoredFuelingPlans(userId, days, action, { includePast: true, alreadyCalculated })
  } catch (err) {
    console.error(`[${action}] Failed to refresh the fueling plans:`, err)
  }
}

/** `refreshFuelingAfterImport` for the run function of an import task. */
export function withFuelingRefresh<P extends { userId: string }, A extends unknown[], R>(
  action: string,
  runImport: (payload: P, ...rest: A) => Promise<R>
) {
  return (payload: P, ...rest: A): Promise<R> =>
    refreshFuelingAfterImport(payload.userId, action, () => runImport(payload, ...rest))
}

/**
 * Refreshes the day of a planned workout that lost its recording, when the recording lies on
 * another local day, as after a change of time zone. The recording's own day is the caller's.
 */
export async function refreshReopenedPlanDay(
  userId: string,
  plannedWorkoutId: string,
  recordedAt: Date,
  action: string
) {
  try {
    const dates = await findPlannedWorkoutDates({ id: plannedWorkoutId, userId })
    const recordedDay = getUserLocalDate(await getUserTimezone(userId), recordedAt)
    await refreshStoredFuelingPlans(userId, dates, action, {
      includePast: true,
      alreadyCalculated: recordedDay
    })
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
