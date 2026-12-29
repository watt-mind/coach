import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { publishActivityEvent } from '../../utils/activity-realtime'
import { recalculateStressAfterDate } from '../../utils/calculate-workout-stress'
import { metabolicService } from '../../utils/services/metabolicService'
import { isNutritionTrackingEnabled } from '../../utils/nutrition/feature'
import { resetPlanWithoutActivities } from '../../utils/planned-workout-linking'
import { promoteBestDuplicate } from '../../utils/duplicate-promotion'
import {
  pbDetectionService,
  type ClearedBackfillMarker
} from '../../utils/services/pbDetectionService'
import {
  refreshCompletedDays,
  refreshReopenedPlanDay
} from '../../utils/nutrition/refresh-stored-fueling'
import { dispatchTask } from '../../utils/task-dispatcher'
import { lockUser, USER_LOCK_TRANSACTION } from '../../utils/user-lock'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Delete workout',
    description: 'Deletes a specific workout by ID.',
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      }
    ],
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
  const user = await requireAuth(event, ['workout:write'])

  const userId = user.id
  const id = getRouterParam(event, 'id')

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Workout ID is required'
    })
  }

  try {
    // For now, we are doing a hard delete.
    // IMPLICATION: If the activity exists on the external provider (Strava, etc.),
    // it WILL be re-ingested during the next full sync or webhook event.
    let pbTypes: string[] = []
    let promotedId: string | undefined
    let promotedDate: Date | undefined
    let clearedMarker: ClearedBackfillMarker | undefined
    let recalculateFrom: Date | null = null
    let reopenedPlanId: string | null = null
    const workout = await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      const workout = await tx.workout.findFirst({ where: { id, userId } })
      if (!workout) {
        throw createError({
          statusCode: 404,
          message: 'Workout not found or access denied'
        })
      }

      recalculateFrom = await promoteBestDuplicate(tx, workout, (promoted, shownOn) => {
        promotedId = promoted
        promotedDate = shownOn
      })

      // Delete associated FitFile if it exists to allow re-upload
      // Note: We use deleteMany to avoid errors if no FitFile is associated
      await tx.fitFile.deleteMany({
        where: { workoutId: id }
      })

      pbTypes = await pbDetectionService.removeForWorkout(userId, id, tx)

      const { plannedWorkoutId } = await tx.workout.delete({
        where: { id }
      })
      await resetPlanWithoutActivities(tx, plannedWorkoutId)
      reopenedPlanId = plannedWorkoutId
      if (pbTypes.length > 0 || promotedId) {
        clearedMarker = await pbDetectionService.clearBackfillMarker(userId, tx)
      }
      return workout
    }, USER_LOCK_TRANSACTION)

    if (pbTypes.length > 0 || promotedId) {
      await dispatchTask(
        'rebuild-personal-bests',
        {
          userId,
          mode: 'rebuild',
          types: pbTypes,
          ...(promotedId && { detectWorkoutId: promotedId }),
          ...(clearedMarker && { clearedMarker })
        },
        { concurrencyKey: userId, tags: [`user:${userId}`] }
      ).catch((err) => {
        // The marker stays cleared, so the next visit of the records rebuilds them all.
        console.error('[WorkoutDelete] Failed to enqueue personal best rebuild:', err)
      })
    }

    if (recalculateFrom) {
      try {
        await recalculateStressAfterDate(userId, recalculateFrom)
      } catch (err) {
        console.error('[WorkoutDelete] Failed to recalculate training load:', err)
      }
    }

    // REACTIVE: Trigger fueling plan update for the workout date
    try {
      if (await isNutritionTrackingEnabled(userId)) {
        await metabolicService.refreshFuelingPlanForWorkout(userId, workout.date)
        if (reopenedPlanId) {
          await refreshReopenedPlanDay(userId, reopenedPlanId, workout.date, 'WorkoutDelete')
        }
      }
    } catch (err) {
      console.error('[WorkoutDelete] Failed to trigger regeneration:', err)
    }
    // The copy that shows again can be on another day.
    if (promotedDate && promotedDate.getTime() !== workout.date.getTime()) {
      await refreshCompletedDays(userId, [promotedDate], 'WorkoutDelete')
    }

    await publishActivityEvent(userId, {
      scope: 'calendar',
      entityType: 'workout',
      entityId: id,
      reason: 'deleted'
    })

    return { success: true }
  } catch (error) {
    if (error instanceof Error && 'statusCode' in error && error.statusCode === 404) throw error
    console.error('Error deleting workout:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to delete workout'
    })
  }
})
