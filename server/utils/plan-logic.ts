import { createError } from 'h3'
import type { Prisma } from '@prisma/client'
import { prisma } from './db'
import { refreshStoredFuelingPlans } from './nutrition/refresh-stored-fueling'
import { findRaceIds, isAthleteRace } from './planned-sessions'
import { ENDED_PLAN_STATUSES } from './plans/ended-plan'
import { findOtherDays } from './plans/moved-sessions'

/** Matches planned workouts that count as not done, neither by status nor by a visible activity. */
export const NOT_COMPLETED = {
  OR: [{ completed: false }, { completed: null }],
  completionStatus: { not: 'COMPLETED' },
  completedWorkouts: { none: { isDuplicate: false } }
} satisfies Prisma.PlannedWorkoutWhereInput

/**
 * Moves the upcoming workouts of these weeks, which belong to one plan. Completed and past ones
 * keep the date they had, and so do the races of the athlete. Call it once the weeks have their new
 * dates. A session that would land on a race, on an illness or injury, or on a day without training
 * time goes to the nearest free day of its week instead. Without one, it keeps its date.
 *
 * @param today The athlete's local day
 * @param leftOut Gets the ids of the sessions that kept their date for want of a free day
 * @returns The ids of the moved workouts
 */
export async function shiftUpcomingWorkouts(
  weekIds: string[],
  daysDelta: number,
  today: Date,
  tx: Prisma.TransactionClient,
  leftOut: string[] = []
): Promise<string[]> {
  if (weekIds.length === 0) return []

  // Completing a workout waits for this change, or was saved before the check below.
  await tx.$queryRaw`
    SELECT "id" FROM "PlannedWorkout"
    WHERE "trainingWeekId" = ANY(${weekIds})
    ORDER BY "id" FOR UPDATE`
  const upcoming = await tx.plannedWorkout.findMany({
    where: {
      trainingWeekId: { in: weekIds },
      date: { gte: today },
      ...NOT_COMPLETED
    },
    select: {
      id: true,
      date: true,
      userId: true,
      externalId: true,
      category: true,
      managedBy: true,
      type: true,
      trainingWeekId: true
    }
  })
  if (upcoming.length === 0) return []
  const raceIds = await findRaceIds(
    tx,
    upcoming[0]!.userId,
    upcoming.map((workout) => workout.externalId)
  )
  const workouts = upcoming.filter((workout) => !isAthleteRace(workout, raceIds))
  if (workouts.length === 0) return []

  // Workouts moved into the past would stay there, also when the change is undone.
  const earliest = new Date(today)
  earliest.setUTCDate(earliest.getUTCDate() - daysDelta)
  if (workouts.some((w) => w.date < earliest)) {
    throw createError({
      statusCode: 409,
      message: 'This change would move upcoming workouts into the past.'
    })
  }

  const otherDays = await findOtherDays(tx, workouts, daysDelta, today)
  const ids = workouts.filter((w) => !otherDays.has(w.id)).map((w) => w.id)
  if (ids.length > 0) {
    await tx.$executeRaw`
    UPDATE "PlannedWorkout"
    SET "date" = "date" + ${daysDelta}::int * interval '1 day', "updatedAt" = ${new Date()}
    WHERE "id" = ANY(${ids})
  `
  }
  for (const [id, date] of otherDays) {
    if (date) {
      await tx.plannedWorkout.update({ where: { id }, data: { date } })
      ids.push(id)
    } else {
      leftOut.push(id)
    }
  }
  return ids
}

/**
 * The workouts linked to the weeks of a plan. Read them before the weeks change and pass them to
 * `relinkPlanWorkouts` afterwards. A template's workouts stay with their weeks.
 */
export async function findPlanWorkoutIds(
  tx: Prisma.TransactionClient,
  planId: string
): Promise<string[]> {
  const workouts = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT workout."id" FROM "PlannedWorkout" workout
    JOIN "TrainingWeek" week ON week."id" = workout."trainingWeekId"
    JOIN "TrainingBlock" block ON block."id" = week."blockId"
    JOIN "TrainingPlan" plan ON plan."id" = block."trainingPlanId"
    WHERE plan."id" = ${planId} AND plan."isTemplate" = false`
  return workouts.map((workout) => workout.id)
}

/**
 * Links each of these workouts to the week of the plan that holds its date, or to none. Completed
 * and past workouts keep their date when the weeks move.
 */
export async function relinkPlanWorkouts(
  tx: Prisma.TransactionClient,
  planId: string,
  workoutIds: string[]
) {
  if (workoutIds.length === 0) return

  await tx.$executeRaw`
    UPDATE "PlannedWorkout" AS workout
    SET "trainingWeekId" = (
      SELECT week."id" FROM "TrainingWeek" week
      JOIN "TrainingBlock" block ON block."id" = week."blockId"
      WHERE block."trainingPlanId" = ${planId}
        AND workout."date" BETWEEN week."startDate"::date AND week."endDate"::date
      ORDER BY week."startDate"
      LIMIT 1
    )
    WHERE workout."id" = ANY(${workoutIds})
  `
}

/**
 * Shifts the dates of blocks, weeks, and upcoming workouts in a plan.
 * Used when a block's duration changes or a block is added/deleted.
 *
 * @param planId The ID of the training plan
 * @param fromOrder The block order to start shifting from (exclusive)
 * @param daysDelta The number of days to shift (positive or negative)
 * @param today The athlete's local day; earlier workouts are not moved
 * @param tx Transaction to run in. Pass it when the shift belongs to a larger write;
 *   without it the shift runs in a transaction of its own.
 * @param leftOut Gets the ids of the sessions that kept their date, see `shiftUpcomingWorkouts`
 * @returns The ids of the moved workouts, to pass to `markMovedPlannedWorkouts`.
 */
export async function shiftPlanDates(
  planId: string,
  fromOrder: number,
  daysDelta: number,
  today: Date,
  tx?: Prisma.TransactionClient,
  leftOut: string[] = []
): Promise<string[]> {
  if (daysDelta === 0) return []
  if (!tx) {
    return prisma.$transaction((ownTx) =>
      shiftPlanDates(planId, fromOrder, daysDelta, today, ownTx, leftOut)
    )
  }

  // 1. Shift subsequent TrainingBlocks
  await tx.$executeRaw`
    UPDATE "TrainingBlock"
    SET "startDate" = "startDate" + ${daysDelta}::int * interval '1 day'
    WHERE "trainingPlanId" = ${planId} AND "order" > ${fromOrder}
  `

  // 2. Shift weeks within those blocks
  // First get the IDs of the blocks being shifted
  const shiftedBlocks = await tx.trainingBlock.findMany({
    where: {
      trainingPlanId: planId,
      order: { gt: fromOrder }
    },
    select: { id: true }
  })
  const shiftedBlockIds = shiftedBlocks.map((b) => b.id)

  if (shiftedBlockIds.length > 0) {
    await tx.$executeRaw`
      UPDATE "TrainingWeek"
      SET "startDate" = "startDate" + ${daysDelta}::int * interval '1 day',
          "endDate" = "endDate" + ${daysDelta}::int * interval '1 day'
      WHERE "blockId" = ANY(${shiftedBlockIds})
    `

    // 3. Shift workouts within those weeks
    const shiftedWeeks = await tx.trainingWeek.findMany({
      where: {
        blockId: { in: shiftedBlockIds }
      },
      select: { id: true }
    })
    return shiftUpcomingWorkouts(
      shiftedWeeks.map((w) => w.id),
      daysDelta,
      today,
      tx,
      leftOut
    )
  }
  return []
}

// calculateWeekTargets moved to server/utils/plans/week-targets.ts (CW-318),
// which accounts for the athlete's chosen volume, recovery weeks, and taper.

/**
 * Call it before a change of a plan's timeline, and the returned function after it: that one
 * refreshes, once, the stored targets of the days which upcoming workouts left or landed on,
 * today or later. Neither fails the change.
 *
 * @param today The athlete's local day
 */
export async function trackPlanFueling(userId: string, planId: string, today: Date) {
  const readDates = async (where: Prisma.PlannedWorkoutWhereInput) => {
    try {
      const rows = await prisma.plannedWorkout.findMany({
        where: { ...where, userId },
        select: { id: true, date: true }
      })
      return new Map(rows.map((row) => [row.id, row.date]))
    } catch (error) {
      console.error('[PlanChange] Failed to read the planned workout dates:', error)
      return null
    }
  }

  const before = await readDates({
    date: { gte: today },
    trainingWeek: {
      block: {
        OR: [
          { trainingPlanId: planId },
          // Their last sessions can go with the change, see `clearDaysTakenOver`.
          { plan: { isTemplate: false, status: { in: [...ENDED_PLAN_STATUSES] } } }
        ]
      }
    }
  })

  return async () => {
    if (!before?.size) return
    const after = await readDates({ id: { in: [...before.keys()] } })
    if (!after) return
    const changed = [...before].flatMap(([id, date]) => {
      const now = after.get(id)
      if (now?.getTime() === date.getTime()) return []
      return now ? [date, now] : [date]
    })
    if (changed.length > 0) await refreshStoredFuelingPlans(userId, changed, 'PlanChange')
  }
}
