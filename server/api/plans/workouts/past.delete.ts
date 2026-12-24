import { prisma } from '../../../utils/db'
import { deleteIntervalsPlannedWorkout } from '../../../utils/intervals'
import { getUserLocalDate, getUserTimezone } from '../../../utils/date'
import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'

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

  // Find past planned workouts that are:
  // 1. Managed by CoachWatts
  // 2. In the past
  // 3. Not completed (flag is false)
  // 4. Not linked to any actual workout (double check)
  const pastWorkouts = await prisma.plannedWorkout.findMany({
    where: {
      userId,
      date: {
        lt: today
      },
      managedBy: 'COACH_WATTS',
      // Saved plan templates store their workouts with placeholder dates in January 1970
      OR: [{ trainingWeekId: null }, { trainingWeek: { block: { plan: { isTemplate: false } } } }],
      completed: false,
      completedWorkouts: {
        none: {}
      }
    }
  })

  let remoteDeleteCount = 0
  let localDeleteCount = 0

  if (pastWorkouts.length > 0) {
    // 1. Delete from remote (Intervals.icu) if integrated
    if (integration) {
      // Process remote deletions
      const results = await Promise.allSettled(
        pastWorkouts.map(async (workout) => {
          if (
            workout.externalId &&
            !workout.externalId.startsWith('ai_gen') &&
            !workout.externalId.startsWith('tmpl_') &&
            /^\d+$/.test(workout.externalId)
          ) {
            await deleteIntervalsPlannedWorkout(integration, workout.externalId)
            remoteDeleteCount++
          }
        })
      )

      // Log errors if any
      results.forEach((result, index) => {
        if (result.status === 'rejected') {
          const workout = pastWorkouts[index]
          console.error(
            `Failed to delete past Intervals workout ${workout?.externalId || 'unknown'}:`,
            result.reason
          )
        }
      })
    }

    // 2. Delete from local DB
    const idsToDelete = pastWorkouts.map((w) => w.id)
    const localDeleteResult = await prisma.plannedWorkout.deleteMany({
      where: {
        id: { in: idsToDelete }
      }
    })
    localDeleteCount = localDeleteResult.count
  }

  return {
    success: true,
    count: localDeleteCount,
    remoteCount: remoteDeleteCount
  }
})
