import type { Prisma } from '@prisma/client'

/**
 * The planned workouts that are training sessions. Only Intervals.icu and the plan generator fill
 * the category with WORKOUT: sessions added by hand have none and those of a library plan have
 * their own, so this leaves out what isn't one, the races, instead of asking for WORKOUT.
 */
export const PLANNED_SESSION_WHERE = {
  OR: [{ category: null }, { category: { notIn: ['EVENT', 'RACE_A', 'RACE_B', 'RACE_C'] } }]
} satisfies Prisma.PlannedWorkoutWhereInput
