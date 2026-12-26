import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { metabolicService } from '../../../utils/services/metabolicService'
import { isNutritionTrackingEnabled } from '../../../utils/nutrition/feature'
import { markAnalysesOutdatedByPlan } from '../../../utils/workout-analysis-result'
import {
  publishLinkEvents,
  resetPlanWithoutActivities
} from '../../../utils/planned-workout-linking'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Unlink workout from planned workout',
    description:
      'Removes the link between a completed workout and a planned workout, marking the planned workout as pending.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              plannedWorkoutId: {
                type: 'string',
                description:
                  'The planned workout to unlink from. Refused with 409 when the workout is linked to another one by now.'
              }
            }
          }
        }
      }
    },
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
      404: { description: 'Workout not found' },
      409: { description: 'The workout is linked to another planned workout by now' }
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

  const expectedPlanId = (await readBody(event))?.plannedWorkoutId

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

  try {
    const unlinked = await prisma.$transaction(async (tx) => {
      // The link may have changed since the check above, and must not change until the commit
      await tx.$queryRaw`SELECT "id" FROM "Workout" WHERE "id" = ${workoutId} FOR UPDATE`
      const current = await tx.workout.findFirst({ where: { id: workoutId, userId } })
      const plannedWorkoutId = current?.plannedWorkoutId
      if (!plannedWorkoutId) return null
      if (expectedPlanId && expectedPlanId !== plannedWorkoutId) {
        throw createError({
          statusCode: 409,
          message: 'This activity is now linked to another planned workout. Nothing was unlinked.'
        })
      }
      const { duplicateOf } = current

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
          ...(duplicateOf ? [{ id: duplicateOf }, { duplicateOf }] : [])
        ],
        id: { not: workoutId }
      }
      const linkedCopies = await tx.workout.findMany({
        where: { ...copies, plannedWorkoutId },
        select: { id: true }
      })
      await tx.workout.updateMany({
        where: { ...copies, plannedWorkoutId },
        data: { plannedWorkoutId: null }
      })
      await tx.workout.updateMany({ where: copies, data: { autoLinkDisabledAt } })

      // The comparison with the plan goes with the link
      await tx.planAdherence.deleteMany({
        where: { workoutId, plannedWorkoutId }
      })

      await resetPlanWithoutActivities(tx, plannedWorkoutId)
      return { plannedWorkoutId, ids: [workoutId, ...linkedCopies.map(({ id }) => id)] }
    })
    if (!unlinked) return { success: true }
    await markAnalysesOutdatedByPlan(unlinked.ids)

    // REACTIVE: Trigger fueling plan update for the workout date
    try {
      if (await isNutritionTrackingEnabled(userId)) {
        await metabolicService.refreshFuelingPlanForWorkout(userId, workout.date)
      }
    } catch (err) {
      console.error('[WorkoutUnlink] Failed to trigger regeneration:', err)
    }

    await publishLinkEvents(userId, workoutId, unlinked.plannedWorkoutId)

    return { success: true }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('Error unlinking workouts:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to unlink workouts'
    })
  }
})
