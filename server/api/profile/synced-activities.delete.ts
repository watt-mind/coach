import { getServerSession } from '../../utils/session'
import { rejectWhileActingAsAthlete } from '../../utils/acting-as-athlete'
import { prisma } from '../../utils/db'
import { getUserLocalDate, getUserTimezone } from '../../utils/date'
import { refreshStoredFuelingPlans } from '../../utils/nutrition/refresh-stored-fueling'
import { Prisma } from '@prisma/client'

defineRouteMeta({
  openAPI: {
    tags: ['Profile'],
    summary: 'Wipe Synced Activities',
    description:
      'Removes all imported workout data, raw fit files, and related performance metrics.',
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

/**
 * The days whose stored targets change with the wipe. Targets are refreshed from today on, so
 * older activities don't matter. Never throws.
 */
async function findChangedDays(userId: string) {
  try {
    const timezone = await getUserTimezone(userId)
    const recent = await prisma.workout.findMany({
      where: { userId, date: { gte: new Date(Date.now() - 48 * 60 * 60 * 1000) } },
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

  // 1. Delete Personal Bests
  const personalBestsDelete = await prisma.personalBest.deleteMany({
    where: { userId }
  })

  // 2. Delete Fit Files
  const fitFilesDelete = await prisma.fitFile.deleteMany({
    where: { userId }
  })

  // 3. Delete Workouts
  // This will cascade delete: exercises, sets, streams, report-workout links, plan-adherence, etc.
  const workoutsDelete = await prisma.$transaction(
    async (tx) => {
      const linked = await tx.workout.findMany({
        where: { userId, plannedWorkoutId: { not: null } },
        select: { plannedWorkoutId: true },
        distinct: ['plannedWorkoutId']
      })
      const deleted = await tx.workout.deleteMany({ where: { userId } })
      // No activity is left, so none of these plans can still be completed.
      await tx.plannedWorkout.updateMany({
        where: { userId, id: { in: linked.map((workout) => workout.plannedWorkoutId!) } },
        data: { completed: false, completionStatus: 'PENDING' }
      })
      return deleted
    },
    // An athlete can have years of activities.
    { timeout: 60_000 }
  )

  // 4. Update User Profile Scores (Reset)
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

  await refreshStoredFuelingPlans(userId, changedDates, 'SyncedActivitiesWipe')

  return {
    success: true,
    counts: {
      workouts: workoutsDelete.count,
      fitFiles: fitFilesDelete.count,
      personalBests: personalBestsDelete.count
    }
  }
})
