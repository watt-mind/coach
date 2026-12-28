import { prisma } from '../../../utils/db'
import { publishActivityEvent } from '../../../utils/activity-realtime'
import {
  deleteIntervalsPlannedWorkout,
  fetchIntervalsPlannedWorkouts
} from '../../../utils/intervals'
import { queuePlannedWorkoutRemoval } from '../../../utils/intervals-sync'
import { getUserLocalDate, getUserTimezone } from '../../../utils/date'
import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { refreshStoredFuelingPlans } from '../../../utils/nutrition/refresh-stored-fueling'
import { NOT_COMPLETED } from '../../../utils/plan-logic'
import { isBeingAdjusted, RUNNING_ADJUSTMENTS } from '../../../utils/structure-generation-run'
import { PUBLISHED_EVENT_TARGETS } from '../../../utils/published-event'
import {
  COMPLETION_FIELDS,
  isCompletedPlannedWorkout,
  removePublishedEventsNow
} from '../../../utils/published-event-removal'

/** The events of a workout on Intervals.icu, also one that only its publish target knows. */
const eventIdsOf = (workout: {
  externalId: string
  publishTargets: { externalId: string | null }[]
}) => [workout.externalId, ...workout.publishTargets.map((target) => target.externalId)]

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }
  rejectWhileActingAsAthlete(session)

  const userId = (session.user as any).id
  // PlannedWorkout.date is a calendar date, so the cutoff is the athlete's local day.
  const today = getUserLocalDate(await getUserTimezone(userId))

  // Fetch user's Intervals integration
  const integration = await prisma.integration.findUnique({
    where: {
      userId_provider: {
        userId,
        provider: 'intervals'
      }
    }
  })

  const futureWorkouts = await prisma.plannedWorkout.findMany({
    where: {
      userId,
      date: {
        gt: today
      }
    },
    include: {
      publishTargets: PUBLISHED_EVENT_TARGETS,
      completedWorkouts: COMPLETION_FIELDS.completedWorkouts,
      structureGenerationRuns: RUNNING_ADJUSTMENTS
    }
  })
  // Completed ones stay with their activity, also when they are dated after today. One that the
  // athlete is having adjusted becomes their own once it is saved.
  const keptWorkouts = futureWorkouts.filter(
    (workout) => isCompletedPlannedWorkout(workout) || isBeingAdjusted(workout)
  )
  // Neither these events nor those of the athlete's own workouts are leftovers.
  const keptEventIds = new Set(
    futureWorkouts
      .filter((workout) => workout.managedBy === 'USER' || keptWorkouts.includes(workout))
      .flatMap(eventIdsOf)
  )

  // 1. Delete LOCAL CoachWatts workouts
  // We only delete workouts explicitly managed by CoachWatts
  const localWorkouts = futureWorkouts.filter(
    (workout) => workout.managedBy === 'COACH_WATTS' && !keptWorkouts.includes(workout)
  )

  let pendingCount = 0
  const keptIds = keptWorkouts.map((workout) => workout.id)

  if (localWorkouts.length > 0) {
    // Process remote deletions for local records
    const removal = await removePublishedEventsNow(userId, integration, localWorkouts)
    pendingCount = removal.pendingCount
    keptIds.push(...removal.keptIds)
  }

  // Delete from local DB
  const localDeleteResult = await prisma.plannedWorkout.deleteMany({
    where: {
      userId,
      date: {
        gt: today
      },
      managedBy: 'COACH_WATTS',
      ...NOT_COMPLETED,
      ...(keptIds.length > 0 ? { id: { notIn: keptIds } } : {})
    }
  })

  // 2. Remote Cleanup (Extended Range)
  // Fetch future events from Intervals to find and delete CoachWatts events
  // that might not be in our local DB (beyond sync horizon or synced incorrectly)
  let remoteDeleteCount = 0

  if (integration) {
    try {
      // The remote range is inclusive, so start tomorrow to keep today's events
      const startDate = new Date(today)
      startDate.setUTCDate(startDate.getUTCDate() + 1)
      const endDate = new Date(today)
      endDate.setUTCDate(endDate.getUTCDate() + 180) // Check next 6 months

      const remoteEvents = await fetchIntervalsPlannedWorkouts(integration, startDate, endDate)

      // Identify events created by CoachWatts via description tag
      const taggedEvents = remoteEvents.filter(
        (e) => e.description?.includes('[CoachWatts]') && !keptEventIds.has(String(e.id))
      )
      // An event can still have an old date there: whatever has a workout here is no leftover.
      const taggedIds = { in: taggedEvents.map((e) => String(e.id)) }
      const remaining = await prisma.plannedWorkout.findMany({
        where: {
          userId,
          OR: [
            { externalId: taggedIds },
            { publishTargets: { some: { provider: 'intervals', externalId: taggedIds } } }
          ]
        },
        select: { externalId: true, publishTargets: PUBLISHED_EVENT_TARGETS }
      })
      const usedIds = new Set(remaining.flatMap(eventIdsOf))
      const cwEvents = taggedEvents.filter((e) => !usedIds.has(String(e.id)))

      if (cwEvents.length > 0) {
        console.log(`Found ${cwEvents.length} orphaned CoachWatts events on Intervals.icu`)

        await Promise.allSettled(
          cwEvents.map(async (e) => {
            try {
              await deleteIntervalsPlannedWorkout(integration, e.id)
              remoteDeleteCount++
            } catch (err) {
              console.error(`Failed to delete remote orphan ${e.id}`, err)
              try {
                await queuePlannedWorkoutRemoval(userId, String(e.id), String(e.id), err)
                pendingCount++
              } catch (queueError) {
                console.error(`Failed to queue the removal of orphan ${e.id}`, queueError)
              }
            }
          })
        )
      }
    } catch (error) {
      console.error('Remote cleanup failed:', error)
      // Non-blocking error
    }
  }

  await publishActivityEvent(userId, {
    scope: 'calendar',
    entityType: 'bulk',
    reason: 'bulk_changed'
  })
  await refreshStoredFuelingPlans(
    userId,
    localWorkouts.map((workout) => workout.date),
    'PlanFutureDelete'
  )

  return {
    success: true,
    count: localDeleteResult.count,
    localCount: localDeleteResult.count,
    remoteOrphanCount: remoteDeleteCount,
    pendingCount
  }
})
