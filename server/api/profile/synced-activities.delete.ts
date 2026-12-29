import { getServerSession } from '../../utils/session'
import { rejectWhileActingAsAthlete } from '../../utils/acting-as-athlete'
import { prisma } from '../../utils/db'
import { getUserLocalDate, getUserTimezone } from '../../utils/date'
import { refreshStoredFuelingPlans } from '../../utils/nutrition/refresh-stored-fueling'
import { lockUser, USER_LOCK_TRANSACTION } from '../../utils/user-lock'
import { pbDetectionService } from '../../utils/services/pbDetectionService'
import { metabolicService } from '../../utils/services/metabolicService'
import { recalculateStressAfterDate } from '../../utils/calculate-workout-stress'
import { withdrawDetectedThresholds } from '../../utils/detected-thresholds'
import { Prisma } from '@prisma/client'
import { removeWorkoutNotices } from '../../utils/workout-analysis-notification'

defineRouteMeta({
  openAPI: {
    tags: ['Profile'],
    summary: 'Wipe Synced Activities',
    description:
      'Removes all imported workout data, raw fit files, and related performance metrics. Manually entered workouts stay.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                counts: {
                  type: 'object',
                  properties: {
                    workouts: { type: 'integer' },
                    fitFiles: { type: 'integer' },
                    personalBests: { type: 'integer' }
                  }
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

/** The days of the last month that the wipe changes. Never throws. */
async function findChangedDays(userId: string) {
  try {
    const timezone = await getUserTimezone(userId)
    const recent = await prisma.workout.findMany({
      where: { userId, date: { gte: new Date(Date.now() - 32 * 24 * 60 * 60 * 1000) } },
      select: { date: true, plannedWorkout: { select: { date: true } } }
    })
    return recent.flatMap((workout) => [
      getUserLocalDate(timezone, workout.date),
      workout.plannedWorkout?.date
    ])
  } catch (err) {
    console.error('[SyncedActivitiesWipe] Failed to read the changed days:', err)
    return []
  }
}

/** Everything but the workouts the athlete entered, which no sync brings back. */
const IMPORTED: Prisma.WorkoutWhereInput = { source: { not: 'manual' } }

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }
  rejectWhileActingAsAthlete(session)

  const userId = (session.user as any).id

  const changedDates = await findChangedDays(userId)

  // 1. Delete Fit Files
  const fitFilesDelete = await prisma.fitFile.deleteMany({
    where: { userId, OR: [{ workoutId: null }, { workout: IMPORTED }] }
  })

  // 2. Delete Workouts and Personal Bests
  // This will cascade delete: exercises, sets, streams, report-workout links, plan-adherence, etc.
  const { workoutsDelete, personalBestsDelete, removedTypes, firstDate } =
    await prisma.$transaction(
      async (tx) => {
        await lockUser(tx, userId)
        const imported = { userId, ...IMPORTED }
        const linked = await tx.workout.findMany({
          where: { ...imported, plannedWorkoutId: { not: null } },
          select: { plannedWorkoutId: true },
          distinct: ['plannedWorkoutId']
        })
        const first = await tx.workout.findFirst({
          where: imported,
          orderBy: { date: 'asc' },
          select: { date: true }
        })
        const removed = await tx.workout.findMany({ where: imported, select: { id: true } })
        await removeWorkoutNotices(
          tx,
          userId,
          removed.map(({ id }) => id)
        )
        // Before the delete, which clears their link to the workout.
        const detected = await tx.metricHistory.findMany({
          where: { userId, source: 'AUTOMATIC', workout: imported },
          select: { workoutId: true },
          distinct: ['workoutId']
        })
        await withdrawDetectedThresholds(
          tx,
          userId,
          detected.map((milestone) => milestone.workoutId!)
        )
        const deleted = await tx.workout.deleteMany({ where: imported })
        // Their records have no workout any more. Only now: a running detection can store one until
        // its workout is gone.
        const removedBests = { userId, workoutId: null }
        const removedTypes = await tx.personalBest.findMany({
          where: removedBests,
          select: { type: true }
        })
        const personalBestsDelete = await tx.personalBest.deleteMany({ where: removedBests })
        // An entered workout that was hidden as the copy of an import is the only one left.
        await tx.workout.updateMany({
          where: { userId, isDuplicate: true, duplicateOf: null },
          data: { isDuplicate: false }
        })
        await tx.plannedWorkout.updateMany({
          where: {
            userId,
            id: { in: linked.map((workout) => workout.plannedWorkoutId!) },
            OR: [{ completedManually: null }, { completedManually: false }],
            completedWorkouts: { none: { isDuplicate: false } }
          },
          data: { completed: false, completionStatus: 'PENDING' }
        })
        // The next visit of the records also checks the entered workouts that became visible.
        await pbDetectionService.clearBackfillMarker(userId, tx)
        return {
          workoutsDelete: deleted,
          personalBestsDelete,
          removedTypes,
          firstDate: first?.date
        }
      },
      // An athlete can have years of activities.
      { ...USER_LOCK_TRANSACTION, timeout: 60_000 }
    )

  // 3. Update User Profile Scores (Reset)
  await prisma.user.update({
    where: { id: userId },
    data: {
      currentFitnessScore: null,
      recoveryCapacityScore: null,
      nutritionComplianceScore: null,
      trainingConsistencyScore: null,
      currentFitnessExplanation: null,
      recoveryCapacityExplanation: null,
      nutritionComplianceExplanation: null,
      trainingConsistencyExplanation: null,
      currentFitnessExplanationJson: Prisma.DbNull,
      recoveryCapacityExplanationJson: Prisma.DbNull,
      nutritionComplianceExplanationJson: Prisma.DbNull,
      trainingConsistencyExplanationJson: Prisma.DbNull,
      hrPowerAlignmentScore: null,
      hrPowerAlignmentExplanation: null,
      hrPowerAlignmentExplanationJson: Prisma.DbNull
    }
  })

  await pbDetectionService.rebuildPBs(
    userId,
    removedTypes.map((record) => record.type)
  )
  if (firstDate) {
    try {
      await recalculateStressAfterDate(userId, firstDate)
    } catch (err) {
      console.error('[SyncedActivitiesWipe] Failed to recalculate training load:', err)
    }
  }

  await refreshStoredFuelingPlans(userId, changedDates, 'SyncedActivitiesWipe')
  await metabolicService.recloseDays(
    userId,
    changedDates.flatMap((date) => date ?? [])
  )

  return {
    success: true,
    counts: {
      workouts: workoutsDelete.count,
      fitFiles: fitFilesDelete.count,
      personalBests: personalBestsDelete.count
    }
  }
})
