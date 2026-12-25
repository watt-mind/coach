import { z } from 'zod'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { calculateWorkoutStress } from '../../utils/calculate-workout-stress'
import { getUserTimezone, parseWorkoutInstant } from '../../utils/date'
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
              plannedWorkoutId: { type: 'string' }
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

const optionalNullableNumber = z
  .union([z.literal(''), z.null(), z.coerce.number().finite()])
  .optional()
  .transform((val) => (val === '' || val === undefined || val === null ? null : val))

const optionalNullableInt = z
  .union([z.literal(''), z.null(), z.coerce.number().int()])
  .optional()
  .transform((val) => (val === '' || val === undefined || val === null ? null : val))

const manualWorkoutSchema = z.object({
  title: z.string().trim().min(1),
  description: z.string().nullable().optional(),
  type: z.string().trim().min(1).optional(),
  date: z
    .string()
    .min(1)
    .refine((val) => !Number.isNaN(new Date(val).getTime()), 'Invalid date'),
  durationSec: z.coerce.number().int().positive(),
  distanceMeters: optionalNullableNumber,
  tss: optionalNullableNumber,
  rpe: optionalNullableInt,
  plannedWorkoutId: z.string().min(1).nullable().optional()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['workout:write'])

  const userId = user.id
  const rawBody = await readBody(event)

  // Validate required fields
  if (!rawBody?.title || !rawBody?.date || !rawBody?.durationSec) {
    throw createError({
      statusCode: 400,
      message: 'Title, date, and duration are required'
    })
  }

  const parsed = manualWorkoutSchema.safeParse(rawBody)
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      message: 'Invalid workout input'
    })
  }
  const body = parsed.data

  // Authorize the optional link before creating anything. The centralized session
  // resolves coach "act as" requests to the athlete, so userId is the effective owner.
  if (body.plannedWorkoutId) {
    const plannedWorkout = await prisma.plannedWorkout.findFirst({
      where: {
        id: body.plannedWorkoutId,
        userId
      },
      select: { id: true }
    })

    if (!plannedWorkout) {
      throw createError({
        statusCode: 404,
        message: 'Planned workout not found'
      })
    }
  }

  try {
    // Create a manual workout entry
    const workout = await workoutRepository.create({
      userId,
      externalId: `manual-${Date.now()}`, // Unique ID for manual entries
      source: 'manual',
      title: body.title,
      description: body.description || null,
      type: body.type || 'Activity',
      date: parseWorkoutInstant(body.date, await getUserTimezone(userId)),
      durationSec: body.durationSec,
      distanceMeters: body.distanceMeters,
      // An entered 0 is a load of 0, not a missing one.
      tss: body.tss,
      rpe: body.rpe,
      plannedWorkoutId: body.plannedWorkoutId || null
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

    // If linked to a planned workout, mark it as completed
    if (body.plannedWorkoutId) {
      await prisma.plannedWorkout.update({
        where: {
          id: body.plannedWorkoutId,
          userId
        },
        data: {
          completed: true,
          completionStatus: 'COMPLETED'
        }
      })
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
    if (error?.statusCode && error.statusCode < 500) throw error
    console.error('Error creating manual workout:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to create manual workout'
    })
  }
})
