import { createError } from 'h3'
import type { Prisma } from '@prisma/client'
import { prisma } from './db'

/** Matches planned workouts that count as not done, neither by status nor by a visible activity. */
export const NOT_COMPLETED = {
  OR: [{ completed: false }, { completed: null }],
  completionStatus: { not: 'COMPLETED' },
  completedWorkouts: { none: { isDuplicate: false } }
} satisfies Prisma.PlannedWorkoutWhereInput

/**
 * Moves the upcoming workouts of these weeks. Completed and past ones keep the date they had.
 *
 * @param today The athlete's local day
 * @returns The ids of the moved workouts
 */
export async function shiftUpcomingWorkouts(
  weekIds: string[],
  daysDelta: number,
  today: Date,
  tx: Prisma.TransactionClient
): Promise<string[]> {
  if (weekIds.length === 0) return []

  const workouts = await tx.plannedWorkout.findMany({
    where: {
      trainingWeekId: { in: weekIds },
      date: { gte: today },
      ...NOT_COMPLETED
    },
    select: { id: true, date: true }
  })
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

  const ids = workouts.map((w) => w.id)
  await tx.$executeRaw`
    UPDATE "PlannedWorkout"
    SET "date" = "date" + ${daysDelta}::int * interval '1 day', "updatedAt" = ${new Date()}
    WHERE "id" = ANY(${ids})
  `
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
 * @returns The ids of the moved workouts, to pass to `markMovedPlannedWorkouts`.
 */
export async function shiftPlanDates(
  planId: string,
  fromOrder: number,
  daysDelta: number,
  today: Date,
  tx?: Prisma.TransactionClient
): Promise<string[]> {
  if (daysDelta === 0) return []
  if (!tx) {
    return prisma.$transaction((ownTx) =>
      shiftPlanDates(planId, fromOrder, daysDelta, today, ownTx)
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
      tx
    )
  }
  return []
}

// calculateWeekTargets moved to server/utils/plans/week-targets.ts (CW-318),
// which accounts for the athlete's chosen volume, recovery weeks, and taper.
