import type { Prisma } from '@prisma/client'
import { prisma } from '../../../utils/db'
import { publishActivityEvent } from '../../../utils/activity-realtime'
import { getUserLocalDate, getUserTimezone } from '../../../utils/date'
import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { PUBLISHED_EVENT_TARGETS } from '../../../utils/published-event'
import { removePublishedEventsNow } from '../../../utils/published-event-removal'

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
  const where = {
    userId,
    date: {
      lt: today
    },
    managedBy: 'COACH_WATTS',
    // Saved plan templates store their workouts with placeholder dates in January 1970
    OR: [{ trainingWeekId: null }, { trainingWeek: { block: { plan: { isTemplate: false } } } }],
    completed: false,
    completedWorkouts: {
      none: { isDuplicate: false }
    }
  } satisfies Prisma.PlannedWorkoutWhereInput
  const pastWorkouts = await prisma.plannedWorkout.findMany({
    where,
    include: { publishTargets: PUBLISHED_EVENT_TARGETS }
  })

  let remoteDeleteCount = 0
  let localDeleteCount = 0
  let pendingCount = 0

  if (pastWorkouts.length > 0) {
    // 1. Delete from remote (Intervals.icu) if integrated
    let keptIds: string[] = []
    if (integration) {
      const removal = await removePublishedEventsNow(userId, integration, pastWorkouts)
      remoteDeleteCount = removal.removedCount
      pendingCount = removal.pendingCount
      keptIds = removal.keptIds
    }

    // 2. Delete from local DB
    const idsToDelete = pastWorkouts.map((w) => w.id).filter((id) => !keptIds.includes(id))
    const localDeleteResult = await prisma.plannedWorkout.deleteMany({
      where: { ...where, id: { in: idsToDelete } }
    })
    localDeleteCount = localDeleteResult.count
    await publishActivityEvent(userId, {
      scope: 'calendar',
      entityType: 'bulk',
      reason: 'bulk_changed'
    })
  }

  return {
    success: true,
    count: localDeleteCount,
    remoteCount: remoteDeleteCount,
    pendingCount
  }
})
