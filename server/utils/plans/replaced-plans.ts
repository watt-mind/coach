import type { Prisma } from '@prisma/client'
import { clearFuturePlanWorkouts } from '../planned-workout-service'
import { ENDED_PLAN_STATUSES } from './ended-plan'
import { addUtcDays } from './insert-weeks'

/** Calendar days, both included. Without `to`, all days from `from` on. */
export interface DayRange {
  from: Date
  to?: Date
}

const utcDay = (date: Date) => new Date(date.toISOString().slice(0, 10))

/** The ended plans that still have weeks or sessions from this day on. */
export async function findEndedPlans(
  tx: Prisma.TransactionClient,
  userId: string,
  from: Date
): Promise<string[]> {
  const plans = await tx.trainingPlan.findMany({
    where: {
      userId,
      isTemplate: false,
      status: { in: [...ENDED_PLAN_STATUSES] },
      blocks: {
        some: {
          weeks: {
            some: {
              OR: [{ endDate: { gte: from } }, { workouts: { some: { date: { gte: from } } } }]
            }
          }
        }
      }
    },
    select: { id: true }
  })
  return plans.map(({ id }) => id)
}

/**
 * The days from `from` on that no block of the new plan still has to fill. On the others the
 * sessions of the replaced plan stay until the block is saved, because its generation can fail.
 */
export async function findDaysToClear(
  tx: Prisma.TransactionClient,
  planId: string,
  from: Date
): Promise<DayRange[]> {
  const blocks = await tx.trainingBlock.findMany({
    where: { trainingPlanId: planId },
    orderBy: { startDate: 'asc' },
    select: {
      startDate: true,
      durationWeeks: true,
      // A generation leaves an explanation on every week.
      weeks: { where: { explanation: { not: null } }, select: { id: true }, take: 1 }
    }
  })
  const ranges: DayRange[] = []
  let next = from
  for (const block of blocks) {
    if (block.weeks.length > 0) continue
    const firstDay = utcDay(block.startDate)
    const dayAfter = addUtcDays(firstDay, block.durationWeeks * 7)
    if (dayAfter <= next) continue
    if (firstDay > next) ranges.push({ from: next, to: addUtcDays(firstDay, -1) })
    next = dayAfter
  }
  return [...ranges, { from: next }]
}

/** Clears the ended plans from these days, for example when a block of the new plan is saved. */
export async function clearEndedPlans(
  tx: Prisma.TransactionClient,
  userId: string,
  { from, to }: DayRange,
  keptWorkoutIds: string[] = []
): Promise<{ dates: Date[]; queuedRemovals: number }> {
  const planIds = to && from > to ? [] : await findEndedPlans(tx, userId, from)
  if (planIds.length === 0) return { dates: [], queuedRemovals: 0 }

  const ofEndedPlans = {
    userId,
    trainingWeek: { block: { trainingPlanId: { in: planIds } } },
    date: { gte: from, ...(to && { lte: to }) }
  } satisfies Prisma.PlannedWorkoutWhereInput
  if (keptWorkoutIds.length > 0) {
    await tx.plannedWorkout.updateMany({
      where: { ...ofEndedPlans, id: { in: keptWorkoutIds } },
      data: { trainingWeekId: null }
    })
  }
  const sessions = await tx.plannedWorkout.findMany({
    where: { ...ofEndedPlans, managedBy: { not: 'USER' } },
    select: { date: true }
  })
  let queuedRemovals = 0
  for (const planId of planIds) {
    queuedRemovals += (await clearFuturePlanWorkouts(tx, userId, planId, from, to)).queuedRemovals
  }
  return { dates: sessions.map(({ date }) => date), queuedRemovals }
}

/**
 * Clears what is left of replaced plans after a change of the timeline: a block with its sessions can
 * now lie on days that were still waiting for another block. Returns the number of queued removals,
 * to pass to `processQueuedRemovals` after the commit. `trackPlanFueling` covers the cleared days.
 */
export async function clearDaysTakenOver(
  tx: Prisma.TransactionClient,
  userId: string,
  planId: string,
  today: Date
): Promise<number> {
  const plan = await tx.trainingPlan.findFirst({
    where: { id: planId, userId, status: 'ACTIVE', isTemplate: false },
    select: { startDate: true }
  })
  if (!plan) return 0
  const start = plan.startDate ? utcDay(plan.startDate) : today
  let queuedRemovals = 0
  for (const days of await findDaysToClear(tx, planId, start > today ? start : today)) {
    queuedRemovals += (await clearEndedPlans(tx, userId, days)).queuedRemovals
  }
  return queuedRemovals
}
