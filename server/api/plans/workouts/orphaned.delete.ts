import { lockUser, USER_LOCK_TRANSACTION } from '../../../utils/user-lock'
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
import { processQueuedRemovals } from '../../../utils/planned-workout-service'
import { loadRaceFilters } from '../../../utils/planned-sessions'
import { NOT_COMPLETED } from '../../../utils/plan-logic'
import { findUpcomingPlanStart } from '../../../utils/plans/plan-of-day'
import { beingAdjustedWhere } from '../../../utils/structure-generation-run'
import {
  COMPLETION_FIELDS,
  deletePlannedWorkoutsAndQueueRemovals,
  isCompletedPlannedWorkout
} from '../../../utils/published-event-removal'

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
  const timezone = await getUserTimezone(userId)
  const today = getUserLocalDate(timezone)

  // Ending a plan leaves its races on the calendar without a week.
  const { isNoRace } = await loadRaceFilters(prisma, userId)

  const orphanSelect = { id: true, date: true } as const

  const localOrphans = await prisma.plannedWorkout.findMany({
    where: {
      userId,
      managedBy: 'COACH_WATTS',
      AND: [NOT_COMPLETED, isNoRace],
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
      date: { gt: today },
      AND: [NOT_COMPLETED, isNoRace]
    },
    select: orphanSelect
  })

  // For future ones with no week, we only delete them if they don't look like today's recommendation.
  // Actually, to be safe, let's only delete past ones with no week, OR any that belong to a known non-active plan.
  // If a user has future CoachWatts workouts with no week, they are likely orphans from a deleted plan.
  // But we should keep "today".

  // The date of every orphan by its id
  const orphans = new Map([...localOrphans, ...futureNoWeekOrphans].map((o) => [o.id, o.date]))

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
            const select = {
              id: true,
              trainingWeekId: true,
              date: true,
              managedBy: true,
              ...COMPLETION_FIELDS
            }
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
              localWorkout.managedBy === 'COACH_WATTS' &&
              !isCompletedPlannedWorkout(localWorkout) &&
              (!localWorkout.trainingWeekId || !activeWeekIds.includes(localWorkout.trainingWeekId))
            ) {
              // In our DB but not in active plan -> ORPHAN, its event goes together with it below
              // Exception: Keep if it's today and has no week (standalone recommendation)
              if (localWorkout.date.getTime() !== today.getTime() || localWorkout.trainingWeekId) {
                orphans.set(localWorkout.id, localWorkout.date)
              }
            }

            if (shouldDelete) {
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

  // 4. Final local cleanup. The scan takes a while, so the rules are checked again at the deletion.
  const removal = await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId)
    const { isNoRace: isStillNoRace } = await loadRaceFilters(tx, userId)
    const nextPlanStart = await findUpcomingPlanStart(tx, userId, today)
    return deletePlannedWorkoutsAndQueueRemovals(tx, userId, {
      id: { in: [...orphans.keys()] },
      managedBy: 'COACH_WATTS',
      OR: [
        // The athlete's day can have changed during the scan: today's recommendation stays.
        { trainingWeekId: null, date: { not: getUserLocalDate(timezone) } },
        {
          trainingWeek: { block: { plan: { isTemplate: false, status: { not: 'ACTIVE' } } } },
          // A replaced plan runs until the next one starts.
          ...(nextPlanStart && {
            NOT: {
              date: { gte: today, lt: nextPlanStart },
              trainingWeek: { block: { plan: { status: 'ARCHIVED' } } }
            }
          })
        }
      ],
      AND: [NOT_COMPLETED, isStillNoRace],
      // An adjusted session becomes the athlete's own once it is saved.
      NOT: beingAdjustedWhere()
    })
  }, USER_LOCK_TRANSACTION)
  pendingCount += removal.queued
  await publishActivityEvent(userId, {
    scope: 'calendar',
    entityType: 'bulk',
    reason: 'bulk_changed'
  })
  await processQueuedRemovals(removal.queued)

  await refreshStoredFuelingPlans(userId, [...orphans.values()], 'PlanOrphanedDelete')

  return {
    success: true,
    localCount: removal.deleted.count,
    remoteCount: remoteDeleteCount,
    pendingCount
  }
})
