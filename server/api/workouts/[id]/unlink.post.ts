import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { metabolicService } from '../../../utils/services/metabolicService'
import { isNutritionTrackingEnabled } from '../../../utils/nutrition/feature'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Unlink workout from planned workout',
    description:
      'Removes the link between a completed workout and a planned workout, marking the planned workout as pending.',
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
    throw createError({ statusCode: 400, message: 'Workout ID is required' })
  }

  // Fetch the workout to get the plannedWorkoutId
  const workout = await prisma.workout.findFirst({
    where: {
      id: workoutId,
      userId
    }
  })

  if (!workout) {
    throw createError({ statusCode: 404, message: 'Workout not found' })
  }

  if (!workout.plannedWorkoutId) {
    // Already unlinked or never linked, just return success
    return { success: true }
  }

  const plannedWorkoutId = workout.plannedWorkoutId

  try {
    await prisma.$transaction(async (tx) => {
      // Unlink the workout and keep automatic matching from linking it again
      const autoLinkDisabledAt = new Date()
      await tx.workout.update({
        where: { id: workoutId },
        data: {
          plannedWorkoutId: null,
          autoLinkDisabledAt
        }
      })

      // Merged copies are the same activity: they must not bring the link back
      const copies = {
        userId,
        OR: [
          { duplicateOf: workoutId },
          ...(workout.duplicateOf
            ? [{ id: workout.duplicateOf }, { duplicateOf: workout.duplicateOf }]
            : [])
        ],
        id: { not: workoutId }
      }
      await tx.workout.updateMany({
        where: { ...copies, plannedWorkoutId },
        data: { plannedWorkoutId: null }
      })
      await tx.workout.updateMany({ where: copies, data: { autoLinkDisabledAt } })

      // The comparison with the plan goes with the link
      await tx.planAdherence.deleteMany({
        where: { workoutId, plannedWorkoutId }
      })

      // Update planned workout status back to pending
      // But first check if ANY OTHER workout is linked to it (unlikely but possible in schema)
      const otherLinkedWorkouts = await tx.workout.count({
        where: {
          plannedWorkoutId: plannedWorkoutId,
          id: { not: workoutId },
          // Merged-away duplicates keep their link but must not count as completions.
          isDuplicate: false
        }
      })

      if (otherLinkedWorkouts === 0) {
        await tx.plannedWorkout.update({
          where: { id: plannedWorkoutId },
          data: {
            completed: false,
            completionStatus: 'PENDING'
          }
        })
      }
    })

    // REACTIVE: Trigger fueling plan update for the workout date
    try {
      if (await isNutritionTrackingEnabled(userId)) {
        await metabolicService.refreshFuelingPlanForWorkout(userId, workout.date)
      }
    } catch (err) {
      console.error('[WorkoutUnlink] Failed to trigger regeneration:', err)
    }

    return { success: true }
  } catch (error) {
    console.error('Error unlinking workouts:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to unlink workouts'
    })
  }
})
