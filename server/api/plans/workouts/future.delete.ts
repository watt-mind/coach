import { prisma } from '../../../utils/db'
import {
  deleteIntervalsPlannedWorkout,
  fetchIntervalsPlannedWorkouts
} from '../../../utils/intervals'
import { queuePlannedWorkoutRemoval } from '../../../utils/intervals-sync'
import { getUserLocalDate, getUserTimezone } from '../../../utils/date'
import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { getPublishedEventId, PUBLISHED_EVENT_TARGETS } from '../../../utils/published-event'
import { refreshStoredFuelingPlans } from '../../../utils/nutrition/refresh-stored-fueling'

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

  // 1. Delete LOCAL CoachWatts workouts
  // We only delete workouts explicitly managed by CoachWatts
  const localWorkouts = await prisma.plannedWorkout.findMany({
    where: {
      userId,
      date: {
        gt: today
      },
      managedBy: 'COACH_WATTS'
    },
    include: { publishTargets: PUBLISHED_EVENT_TARGETS }
  })

  let pendingCount = 0

  if (localWorkouts.length > 0 && integration) {
    // Process remote deletions for local records
    await Promise.allSettled(
      localWorkouts.map(async (workout) => {
        const eventId = getPublishedEventId(workout)
        if (eventId) {
          try {
            await deleteIntervalsPlannedWorkout(integration, eventId)
          } catch (error) {
            console.error(`Failed to delete Intervals workout ${eventId}:`, error)
            await queuePlannedWorkoutRemoval(userId, workout.id, eventId, error)
            pendingCount++
          }
        }
      })
    )
  }

  // Delete from local DB
  const localDeleteResult = await prisma.plannedWorkout.deleteMany({
    where: {
      userId,
      date: {
        gt: today
      },
      managedBy: 'COACH_WATTS'
    }
  })

  const removedDates: Date[] = localWorkouts.map((workout) => workout.date)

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
      const cwEvents = remoteEvents.filter(
        (e) => e.description && e.description.includes('[CoachWatts]')
      )

      if (cwEvents.length > 0) {
        console.log(`Found ${cwEvents.length} orphaned CoachWatts events on Intervals.icu`)

        await Promise.allSettled(
          cwEvents.map(async (e) => {
            try {
              await deleteIntervalsPlannedWorkout(integration, e.id)
              remoteDeleteCount++
            } catch (err) {
              console.error(`Failed to delete remote orphan ${e.id}`, err)
              await queuePlannedWorkoutRemoval(userId, String(e.id), String(e.id), err)
              pendingCount++
            }
          })
        )

        // Ensure they are gone locally too (in case they were mis-labeled in DB)
        const externalIds = cwEvents.map((e) => String(e.id))
        removedDates.push(
          ...cwEvents.flatMap((e) =>
            e.start_date_local ? [new Date(`${e.start_date_local.slice(0, 10)}T00:00:00Z`)] : []
          )
        )
        if (externalIds.length > 0) {
          await prisma.plannedWorkout.deleteMany({
            where: {
              userId,
              externalId: { in: externalIds }
            }
          })
        }
      }
    } catch (error) {
      console.error('Remote cleanup failed:', error)
      // Non-blocking error
    }
  }

  await refreshStoredFuelingPlans(userId, removedDates, 'PlanFutureDelete')

  return {
    success: true,
    count: localDeleteResult.count,
    localCount: localDeleteResult.count,
    remoteOrphanCount: remoteDeleteCount,
    pendingCount
  }
})
