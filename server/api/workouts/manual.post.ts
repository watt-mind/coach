import { randomUUID } from 'node:crypto'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { getSessionRpe } from '../../../shared/training-load'
import { calculateWorkoutStress } from '../../utils/calculate-workout-stress'
import { getUserLocalDate, getUserTimezone, parseWorkoutInstant } from '../../utils/date'
import { assertNotOnFutureDay } from '../../utils/planned-workout-completion'
import { metabolicService } from '../../utils/services/metabolicService'
import { isNutritionTrackingEnabled } from '../../utils/nutrition/feature'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Create manual workout',
    description: 'Creates a manual workout entry for the user.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['title', 'date', 'durationSec'],
            properties: {
              title: { type: 'string' },
              description: { type: 'string' },
              type: { type: 'string' },
              date: {
                type: 'string',
                description: 'ISO date-time, or YYYY-MM-DD for a day in the user timezone'
              },
              durationSec: { type: 'integer' },
              distanceMeters: { type: 'number' },
              tss: { type: 'number' },
              rpe: { type: 'integer' },
              plannedWorkoutId: { type: 'string' },
              entryId: {
                type: 'string',
                description:
                  'Chosen by the client for one entry. Sending the entry again with the same id returns the saved workout.'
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
                workout: { $ref: '#/components/schemas/Workout' }
              }
            }
          }
        }
      },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' },
      404: { description: 'Planned workout not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['workout:write'])

  const userId = user.id
  const body = await readBody(event)

  // Validate required fields
  if (!body.title || !body.date || !body.durationSec) {
    throw createError({
      statusCode: 400,
      message: 'Title, date, and duration are required'
    })
  }

  const durationSec = parseInt(body.durationSec)
  const isGiven = (value: unknown) => value !== undefined && value !== null && value !== ''
  const isNegative = (value: unknown) => isGiven(value) && !(Number(value) >= 0)
  if (!(durationSec > 0) || isNegative(body.distanceMeters) || isNegative(body.tss)) {
    throw createError({
      statusCode: 400,
      message: 'Duration, distance and load must not be negative'
    })
  }
  // 0 stands for no rating. Clients also send decimals, which the whole-number column drops.
  const rpe = isGiven(body.rpe) ? Math.trunc(Number(body.rpe)) : 0
  if (!(Number(body.rpe ?? 0) >= 0 && Number(body.rpe ?? 0) <= 10)) {
    throw createError({ statusCode: 400, message: 'RPE must be a number from 1 to 10' })
  }

  const { entryId } = body
  if (isGiven(entryId) && !(typeof entryId === 'string' && /^[\w-]{1,64}$/.test(entryId))) {
    throw createError({ statusCode: 400, message: 'Invalid entry ID' })
  }
  const timezone = await getUserTimezone(userId)

  // Authorize the optional link before creating anything. The centralized session
  // resolves coach "act as" requests to the athlete, so userId is the effective owner.
  if (body.plannedWorkoutId) {
    const plannedWorkout = await prisma.plannedWorkout.findFirst({
      where: {
        id: body.plannedWorkoutId,
        userId
      },
      select: { id: true, date: true }
    })

    if (!plannedWorkout) {
      throw createError({
        statusCode: 404,
        message: 'Planned workout not found'
      })
    }
    assertNotOnFutureDay(plannedWorkout, timezone)
  }

  const date = parseWorkoutInstant(body.date, timezone)
  if (Number.isNaN(date.getTime())) {
    throw createError({ statusCode: 400, message: 'Invalid date' })
  }
  assertNotOnFutureDay({ date: getUserLocalDate(timezone, date) }, timezone)

  try {
    // Create a manual workout entry
    const data = {
      userId,
      externalId: `manual-${entryId || randomUUID()}`, // Unique ID for manual entries
      source: 'manual',
      title: body.title,
      description: body.description || null,
      type: body.type || 'Activity',
      date,
      durationSec,
      distanceMeters: body.distanceMeters ? parseFloat(body.distanceMeters) : null,
      // An entered 0 is a load of 0, not a missing one.
      tss: body.tss || body.tss === 0 ? parseFloat(body.tss) : null,
      rpe: rpe || null,
      sessionRpe: getSessionRpe(rpe, durationSec),
      plannedWorkoutId: body.plannedWorkoutId || null
    }
    const workout = await workoutRepository
      .create(data, { completePlanned: true })
      .catch(async (error: any) => {
        // Saved by an earlier request whose answer the client did not get.
        const saved =
          error?.code === 'P2002' &&
          (await prisma.workout.findFirst({
            where: { userId, source: data.source, externalId: data.externalId }
          }))
        if (!saved) throw error
        return saved
      })

    // Calculate CTL/ATL for the new workout
    try {
      const { ctl, atl } = await calculateWorkoutStress(workout.id, userId)
      workout.ctl = ctl
      workout.atl = atl
    } catch (error) {
      console.error('Error calculating workout stress metrics:', error)
      // Don't fail the request if stress calculation fails
    }

    // REACTIVE: New completed/manual workouts must refresh same-day fueling targets.
    try {
      if (await isNutritionTrackingEnabled(userId)) {
        await metabolicService.refreshFuelingPlanForWorkout(userId, workout.date)
      }
    } catch (err) {
      console.error('[ManualWorkoutCreate] Failed to trigger regeneration:', err)
    }

    return {
      success: true,
      workout
    }
  } catch (error: any) {
    console.error('Error creating manual workout:', error)
    throw createError({
      statusCode: 500,
      message: error.message || 'Failed to create manual workout'
    })
  }
})
