import type { Prisma } from '@prisma/client'
import { NOT_COMPLETED } from '../plan-logic'

/**
 * The workouts that a new schedule for these days replaces. Only the date counts: a workout moved
 * to another week can still be linked to the week it left.
 */
export function buildWorkoutCleanupQuery(params: {
  userId: string
  startDate: Date
  endDate: Date
  anchorWorkoutIds?: string[]
}) {
  return {
    userId: params.userId,
    date: { gte: params.startDate, lte: params.endDate },
    ...NOT_COMPLETED,
    id: {
      notIn: params.anchorWorkoutIds || []
    }
  } satisfies Prisma.PlannedWorkoutWhereInput
}
