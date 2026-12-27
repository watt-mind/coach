import type { Prisma } from '@prisma/client'
import { publishActivityEvent } from '../activity-realtime'
import { getUserLocalDate, getUserTimezone } from '../date'
import { prisma } from '../db'
import {
  findPlannedWorkoutDates,
  refreshStoredFuelingPlans
} from '../nutrition/refresh-stored-fueling'
import {
  endGeneratedWeeks,
  processQueuedRemovals,
  removeGeneratedPlannedWorkouts
} from '../planned-workout-service'
import { lockUser, USER_LOCK_TRANSACTION } from '../user-lock'
import { clearEndedPlans } from './replaced-plans'
import { retargetWeeks } from './week-targets'

/**
 * The targets that a week gets with another recovery state, or nothing when they stay: the athlete
 * typed them, or the week is off.
 */
export async function recoveryTargets(
  week: { id: string; blockId: string; isRecovery: boolean },
  planId: string,
  isRecovery: boolean
): Promise<{ volumeTargetMinutes?: number; tssTarget?: number }> {
  if (isRecovery === week.isRecovery) return {}
  const plan = await prisma.trainingPlan.findUnique({
    where: { id: planId },
    select: { weeklyVolumeMinutes: true, blocks: { include: { weeks: true } } }
  })
  const [targets] = retargetWeeks({
    blocks: plan?.blocks ?? [],
    chosenVolumeMinutes: plan?.weeklyVolumeMinutes,
    blockId: week.blockId,
    change: { recovery: { weekId: week.id, is: isRecovery } }
  })
  return targets
    ? { volumeTargetMinutes: targets.volumeTargetMinutes, tssTarget: targets.tssTarget }
    : {}
}

/**
 * Saves a week that is set to 0 hours together with the removal of its open generated sessions.
 * Completed and skipped ones, races and what the athlete added or edited stay.
 */
export async function saveWeekOff<T>(
  userId: string,
  week: { id: string; startDate: Date; endDate: Date },
  planId: string,
  save: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  const today = getUserLocalDate(await getUserTimezone(userId))
  const dates = await findPlannedWorkoutDates({
    userId,
    trainingWeekId: week.id,
    managedBy: { not: 'USER' },
    date: { gte: today }
  })
  const { saved, queued } = await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId)
    const saved = await save(tx)
    const from = week.startDate > today ? week.startDate : today
    if (from <= week.endDate) await endGeneratedWeeks(tx, userId, planId, from, week.endDate)
    const queued = await removeGeneratedPlannedWorkouts(tx, userId, [week.id], today, {
      completionStatus: { not: 'SKIPPED' }
    })
    const isActive = await tx.trainingPlan.findFirst({
      where: { id: planId, status: 'ACTIVE', isTemplate: false },
      select: { id: true }
    })
    // Sessions of a replaced plan can still wait there for those of this one.
    const left = isActive
      ? await clearEndedPlans(tx, userId, { from, to: week.endDate })
      : { dates: [], queuedRemovals: 0 }
    dates.push(...left.dates)
    return { saved, queued: queued + left.queuedRemovals }
  }, USER_LOCK_TRANSACTION)

  await publishActivityEvent(userId, {
    scope: 'calendar',
    entityType: 'bulk',
    reason: 'bulk_changed'
  })
  await processQueuedRemovals(queued)
  await refreshStoredFuelingPlans(userId, dates, 'PlanWeekOff')
  return saved
}
