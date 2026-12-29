import type { Nutrition } from '@prisma/client'
import { hasNutritionData } from '../../../shared/nutrition-intake'
import { prisma } from '../db'
import {
  formatDateUTC,
  getEndOfLocalDateUTC,
  getStartOfLocalDateUTC,
  getTimestampDateKey
} from '../date'

type Day = Pick<
  Nutrition,
  'id' | 'date' | 'calories' | 'protein' | 'carbs' | 'fat' | 'waterMl' | 'notes'
>

/**
 * Leaves out the days that an analysis would skip as empty: those without food, water, notes and
 * training. A day also has a row when only its targets were calculated.
 */
export async function withoutEmptyDays<T extends Day>(
  userId: string,
  timezone: string,
  days: T[]
): Promise<T[]> {
  const unclear = days.filter((day) => !hasNutritionData(day))
  if (unclear.length === 0) return days

  const dayKeys = unclear.map(({ date }) => formatDateUTC(date)).sort()
  const [meals, workouts] = await Promise.all([
    prisma.nutrition.findMany({
      where: { userId, id: { in: unclear.map(({ id }) => id) } },
      select: { id: true, breakfast: true, lunch: true, dinner: true, snacks: true }
    }),
    prisma.workout.findMany({
      where: {
        userId,
        date: {
          gte: getStartOfLocalDateUTC(timezone, dayKeys[0]!),
          lte: getEndOfLocalDateUTC(timezone, dayKeys.at(-1)!)
        },
        isDuplicate: false
      },
      select: { date: true }
    })
  ])
  const daysWithMeals = new Set(meals.filter(hasNutritionData).map(({ id }) => id))
  const trainingDays = new Set(workouts.map(({ date }) => getTimestampDateKey(date, timezone)))
  return days.filter(
    (day) =>
      hasNutritionData(day) ||
      daysWithMeals.has(day.id) ||
      trainingDays.has(formatDateUTC(day.date))
  )
}
