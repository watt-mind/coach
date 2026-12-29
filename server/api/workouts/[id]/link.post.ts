import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import {
  assertSameDayAsPlan,
  findVisibleWorkout,
  linkWorkoutToPlannedWorkout,
  publishLinkEvents
} from '../../../utils/planned-workout-linking'
import { markAnalysesOutdatedByPlan } from '../../../utils/workout-analysis-result'
import { metabolicService } from '../../../utils/services/metabolicService'
import { isNutritionTrackingEnabled } from '../../../utils/nutrition/feature'
import { getUserTimezone } from '../../../utils/date'
import { refreshReopenedPlanDay } from '../../../utils/nutrition/refresh-stored-fueling'
import { runSerializable } from '../../../utils/serializable-transaction'
import { lockUser } from '../../../utils/user-lock'
import { assertExpectedLink } from '../../../utils/expected-link'
import { assertSessionAction } from '../../../utils/planned-session-action'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Link workout to planned workout',
    description:
      'Links an existing completed workout to a planned workout, marking the planned workout as completed.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['plannedWorkoutId'],
            properties: {
              plannedWorkoutId: { type: 'string' },
              expectUnlinked: {
                type: 'boolean',
                description: 'Refuse to replace a link to another planned workout.'
              },
              expectedPlannedWorkoutId: {
                type: 'string',
                description:
                  'The planned workout the client saw as linked. Refuse if the link has changed since.'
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
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' },
      404: { description: 'Workout or planned workout not found' },
      409: { description: 'Workout is linked to another planned workout' }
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

  const body = await readBody(event)
  const { plannedWorkoutId, expectUnlinked, expectedPlannedWorkoutId } = body

  if (!plannedWorkoutId) {
    throw createError({
      statusCode: 400,
      message: 'Planned workout ID is required'
    })
  }

  // Verify ownership
  const [workout, plannedWorkout] = await Promise.all([
    prisma.workout.findFirst({
      where: {
        id: workoutId,
        userId
      }
    }),
    prisma.plannedWorkout.findFirst({
      where: {
        id: plannedWorkoutId,
        userId
      }
    })
  ])

  if (!workout || !plannedWorkout) {
    throw createError({
      statusCode: 404,
      message: 'Workout or planned workout not found'
    })
  }

  const timezone = await getUserTimezone(userId)
  if (!workout.isDuplicate) assertSameDayAsPlan(workout, plannedWorkout, timezone)

  try {
    const { linkedWorkout, reopenedPlanId } = await runSerializable(async (tx) => {
      await lockUser(tx, userId)
      // Serializable isolation prevents concurrent relinks from committing a
      // reconciliation based on an obsolete link or remaining-link count.
      const [selected, currentPlan] = await Promise.all([
        tx.workout.findFirst({ where: { id: workoutId, userId } }),
        tx.plannedWorkout.findFirst({ where: { id: plannedWorkoutId, userId } })
      ])
      if (!selected || !currentPlan) {
        throw createError({ statusCode: 404, message: 'Workout or planned workout not found' })
      }
      const currentWorkout = await findVisibleWorkout(tx, selected)
      assertSessionAction(currentPlan)
      assertSameDayAsPlan(currentWorkout, currentPlan, timezone)
      assertExpectedLink(currentWorkout.plannedWorkoutId, plannedWorkoutId, {
        expectUnlinked,
        expectedPlannedWorkoutId
      })
      await linkWorkoutToPlannedWorkout(tx, currentWorkout, plannedWorkoutId)
      // An analysis from before the first link says nothing about another plan
      return {
        linkedWorkout: currentWorkout,
        reopenedPlanId:
          currentWorkout.plannedWorkoutId !== plannedWorkoutId
            ? currentWorkout.plannedWorkoutId
            : null
      }
    })
    if (reopenedPlanId) await markAnalysesOutdatedByPlan([linkedWorkout.id])

    // REACTIVE: Trigger fueling plan update for the workout date
    try {
      if (await isNutritionTrackingEnabled(userId)) {
        await metabolicService.refreshFuelingPlanForWorkout(userId, linkedWorkout.date)
        // The plan it left can lie on another local day, as after a change of time zone
        if (reopenedPlanId) {
          await refreshReopenedPlanDay(userId, reopenedPlanId, linkedWorkout.date, 'WorkoutLink')
        }
      }
    } catch (err) {
      console.error('[WorkoutLink] Failed to trigger regeneration:', err)
    }

    await publishLinkEvents(userId, linkedWorkout.id, plannedWorkoutId)

    return { success: true }
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode) throw error
    console.error('Error linking workouts:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to link workouts'
    })
  }
})
