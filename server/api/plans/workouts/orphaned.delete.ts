import { prisma } from '../../../utils/db'
import {
  deleteIntervalsPlannedWorkout,
  fetchIntervalsPlannedWorkouts
} from '../../../utils/intervals'
import { queuePlannedWorkoutRemoval } from '../../../utils/intervals-sync'
import { getUserLocalDate, getUserTimezone } from '../../../utils/date'
import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { refreshStoredFuelingPlans } from '../../../utils/nutrition/refresh-stored-fueling'
import { processQueuedRemovals } from '../../../utils/planned-workout-service'
import { getPublishedEventId, PUBLISHED_EVENT_TARGETS } from '../../../utils/published-event'
import { deletePlannedWorkoutsAndQueueRemovals } from '../../../utils/published-event-removal'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }
  rejectWhileActingAsAthlete(session)

  const userId = (session.user as any).id

  // 1. Identify active plan week IDs
  const activeWeeks = await prisma.trainingWeek.findMany({
    where: {
      block: {
        plan: {
          userId,
          status: 'ACTIVE'
        }
      }
    },
    select: { id: true }
  })
  const activeWeekIds = activeWeeks.map((w) => w.id)

  // 2. Find local orphaned workouts
  // Orphaned = trainingWeekId is NULL OR not in activeWeekIds
  // AND managedBy is COACH_WATTS
  // AND NOT a current/future standalone recommendation (trainingWeekId is NULL but it's today or later)
  // PlannedWorkout.date is a calendar date, so "today" is the athlete's local day.
  const today = getUserLocalDate(await getUserTimezone(userId))

  const orphanSelect = {
    id: true,
    externalId: true,
    date: true,
    managedBy: true,
    publishTargets: PUBLISHED_EVENT_TARGETS,
    completedWorkouts: { select: { id: true }, take: 1 }
  } as const

  const localOrphans = await prisma.plannedWorkout.findMany({
    where: {
      userId,
      managedBy: 'COACH_WATTS',
      OR: [
        {
          trainingWeekId: null,
          date: { lt: today } // If it's in the past and has no week, it's definitely an orphan
        },
        {
          trainingWeekId: { notIn: activeWeekIds, not: null }, // Belongs to a non-active plan
          trainingWeek: { block: { plan: { isTemplate: false } } } // Saved templates are not orphans
        }
      ]
    },
    select: orphanSelect
  })

  // Also include future ones with no week IF they look like plan-fillers (e.g. part of a deleted plan sequence)
  // Standard standalone recommendations usually only happen for "today".
  // If we have CoachWatts workouts far in the future with no week, they are likely from a deleted plan.
  const futureNoWeekOrphans = await prisma.plannedWorkout.findMany({
    where: {
      userId,
      managedBy: 'COACH_WATTS',
      trainingWeekId: null,
      date: { gt: today }
    },
    select: orphanSelect
  })

  // For future ones with no week, we only delete them if they don't look like today's recommendation.
  // Actually, to be safe, let's only delete past ones with no week, OR any that belong to a known non-active plan.
  // If a user has future CoachWatts workouts with no week, they are likely orphans from a deleted plan.
  // But we should keep "today".

  const allOrphans = [...localOrphans]
  for (const f of futureNoWeekOrphans) {
    // If it's tomorrow or later and has no week, it's almost certainly a plan orphan (CoachWatts doesn't pre-recommend standalone future days)
    allOrphans.push(f)
  }

  // 3. Remote Cleanup (Deep Scan)
  const integration = await prisma.integration.findUnique({
    where: {
      userId_provider: {
        userId,
        provider: 'intervals'
      }
    }
  })

  let remoteDeleteCount = 0
  let pendingCount = 0
  const deletedLocalIds = new Set<string>(allOrphans.map((o) => o.id))
  const removedDates: Date[] = allOrphans.map((o) => o.date)
  // Events the scan removes or queues, and those for which both failed.
  const scannedEventIds = new Set<string>()
  const failedEventIds = new Set<string>()
  const keptLocalIds = new Set<string>()

  if (integration) {
    try {
      // Scan 6 months into the future for any [CoachWatts] tagged workouts
      const scanNow = new Date()
      const startDate = new Date(scanNow)
      startDate.setDate(startDate.getDate() - 7) // also check last week just in case
      const endDate = new Date(scanNow)
      endDate.setDate(endDate.getDate() + 180)

      const remoteWorkouts = await fetchIntervalsPlannedWorkouts(integration, startDate, endDate)

      // Identify workouts on Intervals that CoachWatts should manage
      const remoteCWWorouts = remoteWorkouts.filter(
        (rw) => rw.description && rw.description.includes('[CoachWatts]')
      )

      if (remoteCWWorouts.length > 0) {
        // For each remote workout, check if it's "valid" (linked to our active plan)
        await Promise.allSettled(
          remoteCWWorouts.map(async (rw) => {
            const externalId = String(rw.id)

            // Find if we have this workout locally
            const select = { id: true, trainingWeekId: true, date: true }
            const localWorkout =
              (await prisma.plannedWorkout.findUnique({
                where: { userId_externalId: { userId, externalId } },
                select
              })) ??
              // The event id can be on the publish target only
              (await prisma.plannedWorkout.findFirst({
                where: { userId, publishTargets: { some: { provider: 'intervals', externalId } } },
                select
              }))

            let shouldDelete = false

            if (!localWorkout) {
              // Not in our DB at all, but tagged with [CoachWatts] -> ORPHAN
              // Exception: Keep if it's today (might be a fresh recommendation not yet synced back)
              const workoutDateUTC = new Date(rw.start_date_local.split('T')[0] + 'T00:00:00Z')
              if (workoutDateUTC.getTime() !== today.getTime()) {
                shouldDelete = true
              }
            } else if (
              !localWorkout.trainingWeekId ||
              !activeWeekIds.includes(localWorkout.trainingWeekId)
            ) {
              // In our DB but not in active plan -> ORPHAN
              // Exception: Keep if it's today and has no week (standalone recommendation)
              if (localWorkout.date.getTime() === today.getTime() && !localWorkout.trainingWeekId) {
                // Keep today's standalone
              } else {
                shouldDelete = true
                deletedLocalIds.add(localWorkout.id)
                removedDates.push(localWorkout.date)
              }
            }

            if (shouldDelete) {
              scannedEventIds.add(externalId)
              try {
                await deleteIntervalsPlannedWorkout(integration, externalId)
                remoteDeleteCount++
              } catch (err) {
                console.error(`Failed to delete remote orphan ${externalId}`, err)
                try {
                  await queuePlannedWorkoutRemoval(userId, externalId, externalId, err)
                  pendingCount++
                } catch (queueError) {
                  console.error(`Failed to queue the removal of orphan ${externalId}`, queueError)
                  failedEventIds.add(externalId)
                  if (localWorkout) keptLocalIds.add(localWorkout.id)
                }
              }
            }
          })
        )
      }
    } catch (error) {
      console.error('Remote cleanup deep scan failed:', error)
      // Non-blocking
    }
  }

  // 4. Final local cleanup for anything identified
  // Combine localOrphans and any new orphans found during remote scan
  for (const orphan of allOrphans) {
    const eventId = getPublishedEventId(orphan)
    if (eventId && failedEventIds.has(eventId)) keptLocalIds.add(orphan.id)
  }
  for (const id of keptLocalIds) deletedLocalIds.delete(id)

  // Published events that the scan did not reach, for example of older workouts. The event of a
  // completed workout stays with its activity.
  const unreachedIds = integration
    ? allOrphans
        .filter((orphan) => {
          const eventId = getPublishedEventId(orphan)
          return (
            deletedLocalIds.has(orphan.id) &&
            eventId &&
            !scannedEventIds.has(eventId) &&
            !orphan.completedWorkouts?.length
          )
        })
        .map((orphan) => orphan.id)
    : []

  let localCount = 0
  if (unreachedIds.length > 0) {
    const removal = await prisma.$transaction((tx) =>
      deletePlannedWorkoutsAndQueueRemovals(tx, userId, {
        id: { in: unreachedIds },
        completedWorkouts: { none: {} }
      })
    )
    localCount = removal.deleted.count
    pendingCount += removal.queued
    await processQueuedRemovals(removal.queued)
    for (const id of unreachedIds) deletedLocalIds.delete(id)
  }

  const finalLocalDeleteResult = await prisma.plannedWorkout.deleteMany({
    where: {
      id: { in: Array.from(deletedLocalIds) }
    }
  })

  await refreshStoredFuelingPlans(userId, removedDates, 'PlanOrphanedDelete')

  return {
    success: true,
    localCount: localCount + finalLocalDeleteResult.count,
    remoteCount: remoteDeleteCount,
    pendingCount
  }
})
