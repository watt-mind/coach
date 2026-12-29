import type { Integration, Prisma } from '@prisma/client'
import { deleteIntervalsPlannedWorkout, isIntervalsEventId } from './intervals'
import { hiddenWorkout } from './hidden-workout'
import { NO_INTEGRATION_ERROR, queuePlannedWorkoutRemoval } from './intervals-sync'
import { withAnalysesLosingPlans } from './workout-analysis-result'
import { eventAccount, getPublishedEventId, PUBLISHED_EVENT_TARGETS } from './published-event'

/** The fields that `isCompletedPlannedWorkout` needs. */
export const COMPLETION_FIELDS = {
  completed: true,
  completionStatus: true,
  completedWorkouts: { where: { isDuplicate: false }, select: { id: true }, take: 1 }
} as const

/** The event of a completed workout stays, next to its activity. */
export function isCompletedPlannedWorkout(workout: {
  completed: boolean | null
  completionStatus: string | null
  completedWorkouts: unknown[]
}) {
  return (
    workout.completed ||
    workout.completionStatus === 'COMPLETED' ||
    workout.completedWorkouts.length > 0
  )
}

/**
 * Deletes planned workouts and queues the removal of the events Coach Watts published for them, so
 * that the transaction does not wait on Intervals.icu. Imported events stay, and so do those of
 * completed workouts, next to their activity. Pass `queued` to `processQueuedRemovals` after the
 * commit. With `includeImported`, imported events are removed too, or the next import would bring
 * them back. With `hideImported`, they stay but the next import leaves them out. The events named in
 * `keptEventIds` stay in any case. Without a connection, the removal of published events waits for
 * the next one, and imported events are only left out of it. `hidden` counts the workouts whose
 * imported event stays on Intervals.icu like that.
 */
export async function deletePlannedWorkoutsAndQueueRemovals(
  tx: Prisma.TransactionClient,
  userId: string,
  where: Prisma.PlannedWorkoutWhereInput,
  {
    includeImported = false,
    hideImported = false,
    keptEventIds = []
  }: { includeImported?: boolean; hideImported?: boolean; keptEventIds?: string[] } = {}
): Promise<{ deleted: Prisma.BatchPayload; queued: number; hidden: number }> {
  const scoped = { ...where, userId }
  // Published events are removed whether or not planned workouts are synchronized.
  const isConnected = Boolean(
    await tx.integration.findFirst({ where: { userId, provider: 'intervals' } })
  )
  const candidates = await tx.plannedWorkout.findMany({
    where: scoped,
    select: {
      id: true,
      externalId: true,
      managedBy: true,
      ...(!isConnected && { rawJson: true }),
      ...COMPLETION_FIELDS,
      publishTargets: PUBLISHED_EVENT_TARGETS
    }
  })
  if (candidates.length === 0) return { deleted: { count: 0 }, queued: 0, hidden: 0 }

  const ids = candidates.map((w) => w.id)
  const recordedIds = candidates.filter((w) => w.completedWorkouts?.length).map((w) => w.id)
  const { result: deleted } = await withAnalysesLosingPlans(tx, recordedIds, () =>
    tx.plannedWorkout.deleteMany({ where: { ...scoped, id: { in: ids } } })
  )

  // A workout that no longer matches, for example one completed meanwhile, survives the delete.
  const survivors = await tx.plannedWorkout.findMany({
    where: { id: { in: ids } },
    select: { id: true }
  })
  const removals = candidates.flatMap((workout) => {
    if (survivors.some((s) => s.id === workout.id)) return []
    if (isCompletedPlannedWorkout(workout)) return []
    const externalId =
      getPublishedEventId(workout) ??
      (includeImported && isConnected && isIntervalsEventId(workout.externalId)
        ? workout.externalId
        : null)
    if (!externalId || keptEventIds.includes(externalId)) return []
    return {
      userId,
      entityType: 'planned_workout',
      entityId: workout.id,
      operation: 'DELETE',
      payload: { externalId, ...(!isConnected && eventAccount(workout.rawJson)) },
      status: 'PENDING',
      ...(!isConnected && { error: NO_INTEGRATION_ERROR }),
      attempts: 0
    }
  })
  if (removals.length > 0) await tx.syncQueue.createMany({ data: removals })
  let hiddenCount = 0
  if (hideImported || (includeImported && !isConnected)) {
    const removedIds = new Set(removals.map(({ entityId }) => entityId))
    const kept = candidates.filter(
      ({ id, externalId }) =>
        isIntervalsEventId(externalId) &&
        !removedIds.has(id) &&
        !survivors.some((survivor) => survivor.id === id)
    )
    // The workout of a race comes and goes with the race.
    const races = kept.length
      ? await tx.event.findMany({
          where: {
            userId,
            source: 'intervals',
            externalId: { in: kept.map(({ externalId }) => externalId) }
          },
          select: { externalId: true }
        })
      : []
    const hidden = kept.filter(
      ({ externalId }) => !races.some((race) => race.externalId === externalId)
    )
    hiddenCount = hidden.length
    if (hidden.length > 0) {
      await tx.syncQueue.createMany({
        data: hidden.map((workout) => hiddenWorkout(userId, workout))
      })
    }
  }
  return { deleted, queued: removals.length, hidden: hiddenCount }
}

/**
 * Removes the published events of workouts that are about to be deleted, and queues the failed
 * removals. `keptIds` are the workouts whose removal could not be queued either: deleting them
 * would leave their events behind for good. Without a connection, all removals wait for the next one.
 */
export async function removePublishedEventsNow(
  userId: string,
  integration: Integration | null,
  workouts: Array<Parameters<typeof getPublishedEventId>[0] & { id: string; rawJson?: unknown }>
) {
  let removedCount = 0
  let pendingCount = 0
  const keptIds: string[] = []

  await Promise.all(
    workouts.map(async (workout) => {
      const eventId = getPublishedEventId(workout)
      if (!eventId) return
      try {
        if (!integration) throw new Error(NO_INTEGRATION_ERROR)
        await deleteIntervalsPlannedWorkout(integration, eventId)
        removedCount++
      } catch (error) {
        if (integration) console.error(`Failed to delete Intervals workout ${eventId}:`, error)
        try {
          const account = integration ? {} : eventAccount(workout.rawJson)
          await queuePlannedWorkoutRemoval(
            userId,
            workout.id,
            eventId,
            error,
            ...(account.athleteId ? [account] : [])
          )
          pendingCount++
        } catch (queueError) {
          console.error(`Kept workout ${workout.id}, its removal was not queued:`, queueError)
          keptIds.push(workout.id)
        }
      }
    })
  )

  return { removedCount, pendingCount, keptIds }
}
