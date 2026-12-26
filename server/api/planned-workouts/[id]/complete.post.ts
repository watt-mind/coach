import { getRouterParam } from 'h3'
import { z } from 'zod'
import { requireAuth } from '../../../utils/auth-guard'
import { publishActivityEvent } from '../../../utils/activity-realtime'
import {
  assertSameDayAsPlan,
  linkWorkoutToPlannedWorkout,
  publishLinkEvents
} from '../../../utils/planned-workout-linking'
import { plannedWorkoutRepository } from '../../../utils/repositories/plannedWorkoutRepository'
import { markAnalysesOutdatedByPlan } from '../../../utils/workout-analysis-result'
import { metabolicService } from '../../../utils/services/metabolicService'
import { isNutritionTrackingEnabled } from '../../../utils/nutrition/feature'
import { getUserLocalDate, getUserTimezone } from '../../../utils/date'
import { runSerializable } from '../../../utils/serializable-transaction'

defineRouteMeta({
  openAPI: {
    tags: ['Planned Workouts'],
    summary: 'Complete planned workout',
    description:
      'Marks a planned workout as completed, optionally linking it to an actual workout. Bearer `workout:write`.',
    security: [{ bearerAuth: [] }],
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      }
    ],
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              workoutId: { type: 'string', nullable: true }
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
                success: { type: 'boolean' },
                plannedWorkout: { type: 'object' },
                workout: { type: 'object', nullable: true }
              }
            }
          }
        }
      },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' },
      404: { description: 'Workout not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['workout:write'])
  const userId = user.id
  const plannedWorkoutId = getRouterParam(event, 'id')
  let body: Record<string, any>
  try {
    body = (await readBody(event)) || {}
  } catch {
    throw createError({
      statusCode: 400,
      message: 'Invalid request body'
    })
  }

  if (!plannedWorkoutId) {
    throw createError({
      statusCode: 400,
      message: 'Planned workout ID is required'
    })
  }

  try {
    const plannedWorkout = await plannedWorkoutRepository.getById(plannedWorkoutId, userId)

    if (!plannedWorkout) {
      throw createError({
        statusCode: 404,
        message: 'Planned workout not found'
      })
    }

    let updatedWorkout = null
    let updatedPlannedWorkout

    if (body.workoutId) {
      const timezone = await getUserTimezone(userId)
      const linked = await runSerializable(async (tx) => {
        const [workout, currentPlan] = await Promise.all([
          tx.workout.findFirst({ where: { id: body.workoutId, userId } }),
          tx.plannedWorkout.findFirst({ where: { id: plannedWorkoutId, userId } })
        ])
        if (!workout || !currentPlan) {
          throw createError({
            statusCode: 404,
            message: workout ? 'Planned workout not found' : 'Workout not found'
          })
        }
        assertSameDayAsPlan(workout, currentPlan, timezone)
        return {
          previousPlannedWorkoutId: workout.plannedWorkoutId,
          ...(await linkWorkoutToPlannedWorkout(tx, workout, plannedWorkoutId))
        }
      })
      updatedWorkout = linked.workout
      updatedPlannedWorkout = linked.plannedWorkout
      // An analysis from before the first link says nothing about another plan
      if (linked.previousPlannedWorkoutId && linked.previousPlannedWorkoutId !== plannedWorkoutId) {
        await markAnalysesOutdatedByPlan([updatedWorkout.id])
      }
      await publishLinkEvents(userId, updatedWorkout.id, plannedWorkoutId)
      if (linked.previousPlannedWorkoutId && linked.previousPlannedWorkoutId !== plannedWorkoutId) {
        await publishActivityEvent(userId, {
          scope: 'calendar',
          entityType: 'planned_workout',
          entityId: linked.previousPlannedWorkoutId,
          reason: 'updated'
        })
      }
    } else {
      // UTC is also what athletes without a time zone get, such as those who only use the mobile app.
      // Their today can already be the next day, so only a day that has begun nowhere is refused.
      const timezone = await getUserTimezone(userId)
      const today = getUserLocalDate(timezone === 'UTC' ? 'Pacific/Kiritimati' : timezone)
      if (plannedWorkout.date > today) {
        throw createError({
          statusCode: 400,
          message: 'A workout on a future day cannot be marked as done.'
        })
      }
      updatedPlannedWorkout = await plannedWorkoutRepository.update(plannedWorkoutId, userId, {
        completed: true,
        completedManually: true,
        completionStatus: 'COMPLETED'
      })
    }

    try {
      if (await isNutritionTrackingEnabled(userId)) {
        if (updatedWorkout) {
          await metabolicService.refreshFuelingPlanForWorkout(userId, updatedWorkout.date)
        } else {
          await metabolicService.calculateFuelingPlanForDate(userId, plannedWorkout.date, {
            persist: true
          })
        }
      }
    } catch (err) {
      console.error('[PlannedWorkoutComplete] Failed to trigger regeneration:', err)
    }

    return {
      success: true,
      plannedWorkout: updatedPlannedWorkout,
      workout: updatedWorkout
    }
  } catch (error: any) {
    if (error.statusCode) {
      throw error
    }
    console.error('Error marking planned workout complete:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to mark planned workout complete'
    })
  }
})
