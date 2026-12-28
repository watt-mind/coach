import { getUserLocalDate, getUserTimezone } from '../date'
import { prisma } from '../db'
import { isIntervalsEventId } from '../intervals'
import { refreshStoredFuelingPlans } from '../nutrition/refresh-stored-fueling'
import { hasNoDuration } from '../planned-workout-kind'
import {
  isPlannedWorkoutSyncEnabled,
  processQueuedRemovals,
  queueMovedPlannedWorkouts
} from '../planned-workout-service'
import {
  dispatchSavedGeneration,
  restartStructureGeneration
} from '../planned-workout-structure-trigger'
import { findInterruptedRestarts } from '../structure-generation-run'
import { hasRenderableStructure } from '../structured-workout-persistence'
import { addUtcDays } from './insert-weeks'

/** Every day from today to the end of the plan, as the days that workouts moved from are not known. */
async function remainingDays(userId: string, plan: any, workouts: any[]) {
  const today = getUserLocalDate(await getUserTimezone(userId))
  const weeks: any[] = plan.blocks.flatMap((block: any) => block.weeks)
  const ends = [...workouts.map(({ date }) => date), ...weeks.flatMap((week) => week.endDate ?? [])]
  const last = Math.max(...ends.map((end) => new Date(end).getTime()))
  const days: Date[] = []
  for (let day = today; day.getTime() <= last; day = addUtcDays(day, 1)) days.push(day)
  return days
}

/**
 * Does what a save of the plan editor still has to do after its commit, for a request that finds
 * its plan saved: the first one may have been interrupted there. It works from what is stored, so
 * running it when nothing is left, or next to the first request, does no harm.
 */
export async function resumeArchitectFollowUp(plan: any, userId: string) {
  if (plan.isTemplate !== false) return
  const workouts: any[] = plan.blocks.flatMap((block: any) =>
    block.weeks.flatMap((week: any) => week.workouts)
  )

  const unpublished = workouts.filter(
    ({ syncStatus, externalId }) => syncStatus === 'PENDING' && isIntervalsEventId(externalId)
  )
  if (unpublished.length && (await isPlannedWorkoutSyncEnabled(userId))) {
    const queued = await prisma.syncQueue.findMany({
      where: {
        userId,
        entityType: 'planned_workout',
        entityId: { in: unpublished.map((workout) => workout.id) },
        operation: { in: ['CREATE', 'UPDATE'] },
        status: 'PENDING'
      },
      select: { entityId: true, structureRevision: true }
    })
    // The queue sends the workout as it is then, but drops an entry of an older revision.
    const isQueued = (workout: any) =>
      queued.some(
        ({ entityId, structureRevision }) =>
          entityId === workout.id &&
          (structureRevision === null || structureRevision === workout.structureRevision)
      )
    const missingIds = unpublished.filter((workout) => !isQueued(workout)).map(({ id }) => id)
    await queueMovedPlannedWorkouts(userId, missingIds)
  }
  const removals = await prisma.syncQueue.count({
    where: { userId, entityType: 'planned_workout', operation: 'DELETE', status: 'PENDING' }
  })
  await processQueuedRemovals(removals)

  const withoutSteps = workouts.filter(
    (workout) => !hasRenderableStructure(workout.structuredWorkout) && !hasNoDuration(workout)
  )
  const { toRestart, toDispatch } = await findInterruptedRestarts(withoutSteps.map(({ id }) => id))
  for (const restart of toRestart) {
    const { structureRevision } = withoutSteps.find(({ id }) => id === restart.plannedWorkoutId)
    await restartStructureGeneration({ userId, structureRevision, ...restart })
  }
  for (const run of toDispatch) await dispatchSavedGeneration(userId, run)

  if (workouts.length) {
    await refreshStoredFuelingPlans(
      userId,
      await remainingDays(userId, plan, workouts),
      'PlanArchitect'
    )
  }
}
