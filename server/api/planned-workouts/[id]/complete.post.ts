import type { Prisma } from '@prisma/client'
import { getRouterParam } from 'h3'
import { z } from 'zod'

import { publishActivityEvent } from '../../../utils/activity-realtime'
import { requireAuth } from '../../../utils/auth-guard'
import { getUserTimezone } from '../../../utils/date'
import { assertExpectedLink } from '../../../utils/expected-link'
import { isNutritionTrackingEnabled } from '../../../utils/nutrition/feature'
import { refreshReopenedPlanDay } from '../../../utils/nutrition/refresh-stored-fueling'
import { assertSessionAction } from '../../../utils/planned-session-action'
import {
  assertNotOnFutureDay,
  markSkippedBeforeDone,
  wasSkippedBeforeDone
} from '../../../utils/planned-workout-completion'
import {
  assertSameDayAsPlan,
  findVisibleWorkout,
  linkWorkoutToPlannedWorkout,
  publishLinkEvents
} from '../../../utils/planned-workout-linking'
import { plannedWorkoutRepository } from '../../../utils/repositories/plannedWorkoutRepository'
import { runSerializable } from '../../../utils/serializable-transaction'
import { metabolicService } from '../../../utils/services/metabolicService'
import { lockUser } from '../../../utils/user-lock'
import { markAnalysesOutdatedByPlan } from '../../../utils/workout-analysis-result'

defineRouteMeta({
  openAPI: {
    tags: ['Planned Workouts'],
    summary: 'Complete planned workout',
    description:
      'Marks a planned workout as completed, optionally linking it to an actual workout. Without `workoutId`, one that an activity has already completed is returned unchanged. Bearer `workout:write`.',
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
              sourceDate: { type: 'string', format: 'date' },
              workoutId: { type: 'string', nullable: true },
              expectUnlinked: {
                type: 'boolean',
                description: 'Answer 409 if the activity is linked to another planned workout.'
              },
              expectedPlannedWorkoutId: {
                type: 'string',
                description: 'Answer 409 unless the activity is still linked to this one.'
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
      404: { description: 'Workout not found' },
      409: { description: 'The activity is not linked as expected' }
    }
  }
})

/** A recording has completed the session, so there is nothing left to mark. Nothing was saved. */
class CompletedByActivity extends Error {}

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

    assertSessionAction(plannedWorkout, body.sourceDate)
    let updatedWorkout = null
    let updatedPlannedWorkout
    let reopenedPlanId: string | null = null

    if (body.workoutId) {
      const timezone = await getUserTimezone(userId)
      const linked = await runSerializable(async (tx) => {
        await lockUser(tx, userId)
        const [selected, currentPlan] = await Promise.all([
          tx.workout.findFirst({ where: { id: body.workoutId, userId } }),
          tx.plannedWorkout.findFirst({ where: { id: plannedWorkoutId, userId } })
        ])
        if (!selected || !currentPlan) {
          throw createError({
            statusCode: 404,
            message: selected ? 'Planned workout not found' : 'Workout not found'
          })
        }
        const workout = await findVisibleWorkout(tx, selected)
        assertSessionAction(currentPlan, body.sourceDate)
        assertSameDayAsPlan(workout, currentPlan, timezone)
        assertExpectedLink(workout.plannedWorkoutId, plannedWorkoutId, body)
        return {
          previousPlannedWorkoutId: workout.plannedWorkoutId,
          ...(await linkWorkoutToPlannedWorkout(tx, workout, plannedWorkoutId))
        }
      })
      updatedWorkout = linked.workout
      updatedPlannedWorkout = linked.plannedWorkout
      if (linked.previousPlannedWorkoutId !== plannedWorkoutId) {
        reopenedPlanId = linked.previousPlannedWorkoutId
      }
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
      const timezone = await getUserTimezone(userId)
      const changes: Prisma.PlannedWorkoutUpdateInput = {
        completed: true,
        completedManually: true,
        completionStatus: 'COMPLETED'
      }
      updatedPlannedWorkout = await plannedWorkoutRepository.update(
        plannedWorkoutId,
        userId,
        changes,
        (current) => {
          assertSessionAction(current, body.sourceDate)
          if (current.completed && current.completedWorkouts.length > 0) {
            throw new CompletedByActivity()
          }
          assertNotOnFutureDay(current, timezone)
          // A repeated request leaves what the first one has noted.
          if (current.completed) return
          const wasSkipped = current.completionStatus === 'SKIPPED'
          if (wasSkipped !== wasSkippedBeforeDone(current.lastGenerationContext)) {
            changes.lastGenerationContext = markSkippedBeforeDone(
              current.lastGenerationContext,
              wasSkipped
            )
          }
        }
      )
    }

    try {
      if (await isNutritionTrackingEnabled(userId)) {
        if (updatedWorkout) {
          await metabolicService.refreshFuelingPlanForWorkout(userId, updatedWorkout.date)
          // The plan it left can lie on another local day, as after a change of time zone
          if (reopenedPlanId) {
            await refreshReopenedPlanDay(
              userId,
              reopenedPlanId,
              updatedWorkout.date,
              'PlannedWorkoutComplete'
            )
          }
        } else {
          await metabolicService.calculateFuelingPlanForDate(userId, updatedPlannedWorkout.date, {
            persist: true
          })
          await metabolicService.recloseDays(userId, [updatedPlannedWorkout.date])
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
    if (error instanceof CompletedByActivity) {
      const current = await plannedWorkoutRepository.getById(plannedWorkoutId, userId)
      return { success: true, plannedWorkout: current, workout: null }
    }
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
