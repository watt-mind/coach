import type { Prisma } from '@prisma/client'

const NOT_TRAINING = ['Note', 'Rest']
const RACES = ['EVENT', 'RACE_A', 'RACE_B', 'RACE_C']

/** The planned workouts that put load on the athlete: races too, but no notes and rest days. */
export const PLANNED_LOAD_WHERE = {
  AND: [
    { OR: [{ category: null }, { category: { notIn: NOT_TRAINING } }] },
    { OR: [{ type: null }, { type: { notIn: NOT_TRAINING } }] }
  ]
} satisfies Prisma.PlannedWorkoutWhereInput

/**
 * The planned workouts that are training sessions, without races, notes and rest days. Only
 * Intervals.icu and the plan generator fill the category with WORKOUT: sessions added by hand have
 * none and those of a library plan have their own, so this doesn't ask for WORKOUT. An empty field
 * doesn't match `notIn` in SQL, hence the null checks.
 */
export const PLANNED_SESSION_WHERE = {
  AND: [
    { OR: [{ category: null }, { category: { notIn: [...RACES, ...NOT_TRAINING] } }] },
    { OR: [{ type: null }, { type: { notIn: NOT_TRAINING } }] }
  ]
} satisfies Prisma.PlannedWorkoutWhereInput
