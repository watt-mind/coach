import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { publishActivityEvent } from '../../../utils/activity-realtime'
import { refreshCompletedDays } from '../../../utils/nutrition/refresh-stored-fueling'
import { lockUser } from '../../../utils/user-lock'
import { completeLinkedPlan } from '../../../utils/planned-workout-linking'
import { dispatchTask } from '../../../utils/task-dispatcher'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Unlink duplicate workout',
    description: 'Removes the duplicate relationship between workouts.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      404: { description: 'Workout not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const userId = (session.user as any).id
  const workoutId = getRouterParam(event, 'id')

  if (!workoutId) {
    throw createError({
      statusCode: 400,
      message: 'Workout ID is required'
    })
  }

  try {
    const workout = await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      const workout = await tx.workout.findFirst({
        where: {
          id: workoutId,
          userId
        },
        select: {
          id: true,
          isDuplicate: true,
          duplicateOf: true,
          separatedFromIds: true,
          plannedWorkoutId: true,
          date: true
        }
      })

      if (!workout) {
        throw createError({
          statusCode: 404,
          message: 'Workout not found'
        })
      }

      if (!workout.isDuplicate && !workout.duplicateOf) {
        return null
      }

      // Remember the copies it was merged with, so that deduplication keeps them apart
      const copies = workout.duplicateOf
        ? await tx.workout.findMany({
            where: {
              userId,
              OR: [{ id: workout.duplicateOf }, { duplicateOf: workout.duplicateOf }],
              id: { not: workoutId }
            },
            select: { id: true }
          })
        : []
      await tx.workout.update({
        where: { id: workoutId },
        data: {
          isDuplicate: false,
          duplicateOf: null,
          separatedFromIds: {
            set: [...new Set([...workout.separatedFromIds, ...copies.map((w) => w.id)])]
          }
        }
      })
      await completeLinkedPlan(tx, workout.plannedWorkoutId)
      return workout
    })
    if (!workout) return { success: true }

    await refreshCompletedDays(userId, [workout.date], 'WorkoutUnlinkDuplicate')

    // The merge gave this workout's records to the primary.
    await dispatchTask(
      'rebuild-personal-bests',
      {
        userId,
        mode: 'reconcile',
        reconcileWorkoutId: workout.duplicateOf || undefined,
        detectWorkoutId: workoutId
      },
      { concurrencyKey: userId, tags: [`user:${userId}`] }
    ).catch(async (error) => {
      console.error('[WorkoutUnlink] Failed to enqueue personal best reconciliation:', error)
      // The next visit of the records then rebuilds them all.
      await prisma.user
        .update({ where: { id: userId }, data: { personalBestsBackfilledAt: null } })
        .catch(() => {})
    })

    await recalculateStressAfterDate(userId, workout.date)
    await publishActivityEvent(userId, {
      scope: 'calendar',
      entityType: 'workout',
      entityId: workoutId,
      reason: 'updated'
    })

    return { success: true }
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Error unlinking duplicate workout:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to unlink duplicate workout'
    })
  }
})
