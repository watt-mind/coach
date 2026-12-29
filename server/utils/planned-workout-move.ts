import type { Prisma } from '@prisma/client'
import { athleteTakeoverFields } from './planned-workout-takeover'

/** Moving a skipped workout to another day plans it again. */
export function reopenIfSkipped(workout: { completionStatus?: string | null }) {
  return workout.completionStatus === 'SKIPPED' ? { completionStatus: 'PENDING' as const } : {}
}

/**
 * The week a workout belongs to after a move to `date`: the one of the same plan that covers the
 * day, or none. Recalculating the week it left must not replace it. Workouts of saved templates
 * have placeholder dates and stay in their week.
 */
export async function trainingWeekAfterMove(
  client: Prisma.TransactionClient,
  workout: Parameters<typeof athleteTakeoverFields>[0] & { trainingWeekId?: string | null },
  date: Date
): Promise<Prisma.PlannedWorkoutUpdateInput> {
  if (!workout.trainingWeekId) return {}
  const week = await client.trainingWeek.findUnique({
    where: { id: workout.trainingWeekId },
    select: { block: { select: { trainingPlanId: true, plan: { select: { isTemplate: true } } } } }
  })
  if (!week || week.block.plan.isTemplate) return {}

  const endOfDay = new Date(date)
  endOfDay.setUTCHours(23, 59, 59, 999)
  const newWeek = await client.trainingWeek.findFirst({
    where: {
      block: { trainingPlanId: week.block.trainingPlanId },
      startDate: { lte: endOfDay },
      endDate: { gte: date }
    },
    orderBy: { startDate: 'desc' },
    select: { id: true }
  })
  return newWeek
    ? { trainingWeek: { connect: { id: newWeek.id } } }
    : { trainingWeek: { disconnect: true }, ...athleteTakeoverFields(workout) }
}
