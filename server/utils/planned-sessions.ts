import type { Prisma } from '@prisma/client'
import { isPlannedNote } from '../../shared/planned-note'

const NOT_TRAINING = ['Note', 'Rest']
export const RACE_CATEGORIES = ['EVENT', 'RACE_A', 'RACE_B', 'RACE_C']

/** Ids of the calendar events among these that are races; those keep their own date. */
export async function findRaceIds(
  client: Prisma.TransactionClient,
  userId: string,
  externalIds: string[]
) {
  if (externalIds.length === 0) return new Set<string>()
  const races = await client.event.findMany({
    where: { userId, source: 'intervals', externalId: { in: externalIds } },
    select: { externalId: true }
  })
  return new Set(races.map((race) => race.externalId))
}

/**
 * Whether a planned workout is a race of the athlete. One that Coach Watts copied from a plan
 * template is not, unless it has an event: it is a session of its plan.
 */
export const isAthleteRace = (
  workout: { externalId: string; category: string | null; managedBy: string },
  raceIds: Set<string | null>
) =>
  raceIds.has(workout.externalId) ||
  (workout.managedBy === 'USER' && RACE_CATEGORIES.includes(workout.category ?? ''))

/**
 * Whether a planned workout is a session that the athlete made or took over. No generator replaces
 * it, so a new schedule has to be planned around it while it is open.
 */
export const isOwnSession = (
  workout: Parameters<typeof isAthleteRace>[0] & { type?: string | null },
  raceIds: Set<string | null>
) => workout.managedBy === 'USER' && !isPlannedNote(workout) && !isAthleteRace(workout, raceIds)

/** `isAthleteRace` as filters: the races among an athlete's planned workouts, and the others. */
export async function loadRaceFilters(client: Prisma.TransactionClient, userId: string) {
  const races = await client.event.findMany({
    where: { userId, source: 'intervals', externalId: { not: null } },
    select: { externalId: true }
  })
  const externalIds = races.map((race) => race.externalId!)
  return {
    isRace: {
      OR: [
        { externalId: { in: externalIds } },
        { category: { in: RACE_CATEGORIES }, managedBy: 'USER' }
      ]
    },
    isNoRace: {
      externalId: { notIn: externalIds },
      AND: [
        {
          OR: [
            { category: null },
            { category: { notIn: RACE_CATEGORIES } },
            { managedBy: { not: 'USER' } }
          ]
        }
      ]
    }
  } satisfies Record<string, Prisma.PlannedWorkoutWhereInput>
}

/**
 * The planned workouts of the calendar. Saved plan templates store theirs with placeholder dates in
 * January 1970.
 */
export const NOT_TEMPLATE_WHERE = {
  OR: [{ trainingWeekId: null }, { trainingWeek: { block: { plan: { isTemplate: false } } } }]
} satisfies Prisma.PlannedWorkoutWhereInput

/** Everything but the notes, for lists of what the athlete has ahead of them. */
export const NOT_NOTE_WHERE = {
  AND: [
    { OR: [{ category: null }, { category: { not: 'Note' } }] },
    { OR: [{ type: null }, { type: { not: 'Note' } }] }
  ]
} satisfies Prisma.PlannedWorkoutWhereInput

/** Which sessions compliance counts: those of past days, and today's once they are done. */
export function dueSessionWhere(today: Date) {
  return {
    OR: [
      { date: { lt: today }, completionStatus: { not: 'SKIPPED' } },
      { date: today, completed: true }
    ]
  } satisfies Prisma.PlannedWorkoutWhereInput
}

/**
 * The same rule over sessions counted per day, for athletes whose "today" differs. Today's open
 * sessions are reported apart: they are planned, but not due yet.
 */
export function countDueSessions(
  rows: Array<{
    date: Date
    completed: boolean | null
    completionStatus?: string
    _count: { _all: number }
  }>,
  today: Date,
  since: Date
) {
  let plannedCount = 0
  let completedCount = 0
  let openTodayCount = 0
  for (const { date, completed, completionStatus, _count } of rows) {
    if (date < since || date > today) continue
    if (!completed && date.getTime() === today.getTime()) {
      openTodayCount += _count._all
      continue
    }
    if (completionStatus === 'SKIPPED') continue
    plannedCount += _count._all
    if (completed) completedCount += _count._all
  }
  return { plannedCount, completedCount, openTodayCount }
}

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
    { OR: [{ category: null }, { category: { notIn: [...RACE_CATEGORIES, ...NOT_TRAINING] } }] },
    { OR: [{ type: null }, { type: { notIn: NOT_TRAINING } }] }
  ]
} satisfies Prisma.PlannedWorkoutWhereInput

/** Marked as done without a visible activity. A reopened plan can have the one from its old date. */
export const COMPLETED_WITHOUT_RECORDING = {
  completed: true,
  completedWorkouts: { none: { isDuplicate: false } }
} satisfies Prisma.PlannedWorkoutWhereInput
