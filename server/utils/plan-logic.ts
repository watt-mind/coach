import type { Prisma } from '@prisma/client'
import { prisma } from './db'

/**
 * Shifts the dates of blocks, weeks, and workouts in a plan.
 * Used when a block's duration changes or a block is added/deleted.
 *
 * @param planId The ID of the training plan
 * @param fromOrder The block order to start shifting from (exclusive)
 * @param daysDelta The number of days to shift (positive or negative)
 * @param tx Transaction to run in. Pass it when the shift belongs to a larger write;
 *   without it the shift runs in a transaction of its own.
 * @returns The ids of the shifted weeks. Pass their workouts to `markMovedPlannedWorkouts`.
 */
export async function shiftPlanDates(
  planId: string,
  fromOrder: number,
  daysDelta: number,
  tx?: Prisma.TransactionClient
): Promise<string[]> {
  if (daysDelta === 0) return []
  if (!tx) {
    return prisma.$transaction((ownTx) => shiftPlanDates(planId, fromOrder, daysDelta, ownTx))
  }

  const interval = `${daysDelta} days`

  // 1. Shift subsequent TrainingBlocks
  await tx.$executeRawUnsafe(
    `UPDATE "TrainingBlock" 
     SET "startDate" = "startDate" + interval '${interval}'
     WHERE "trainingPlanId" = $1 AND "order" > $2`,
    planId,
    fromOrder
  )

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
    await tx.$executeRawUnsafe(
      `UPDATE "TrainingWeek"
       SET "startDate" = "startDate" + interval '${interval}',
           "endDate" = "endDate" + interval '${interval}'
       WHERE "blockId" = ANY($1)`,
      shiftedBlockIds
    )

    // 3. Shift workouts within those weeks
    const shiftedWeeks = await tx.trainingWeek.findMany({
      where: {
        blockId: { in: shiftedBlockIds }
      },
      select: { id: true }
    })
    const shiftedWeekIds = shiftedWeeks.map((w) => w.id)

    if (shiftedWeekIds.length > 0) {
      await tx.$executeRawUnsafe(
        `UPDATE "PlannedWorkout"
         SET "date" = "date" + interval '${interval}'
         WHERE "trainingWeekId" = ANY($1)`,
        shiftedWeekIds
      )
    }
    return shiftedWeekIds
  }
  return []
}

// calculateWeekTargets moved to server/utils/plans/week-targets.ts (CW-318),
// which accounts for the athlete's chosen volume, recovery weeks, and taper.
