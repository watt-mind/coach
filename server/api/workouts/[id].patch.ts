import type { Workout } from '@prisma/client'
import { z } from 'zod/v3'
import { requireAuth } from '../../utils/auth-guard'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { toPrismaInputJsonValue } from '../../utils/prisma-json'
import {
  hasProtectedIntervalsTags,
  mergeWorkoutTags,
  normalizeTagList
} from '../../utils/workout-tags'
import { workoutValueError } from '../../utils/workout-values'
import { getUserTimezone, parseWorkoutInstant, startsWithImpossibleDay } from '../../utils/date'
import { editWorkout } from '../../utils/services/workoutEditService'

const patchSchema = z.object({
  title: z.string().optional(),
  type: z.string().optional(),
  date: z.string().optional(),
  description: z.string().optional().nullable(),
  durationSec: z.number().optional(),
  distanceMeters: z.number().optional().nullable(),
  trainingLoad: z.number().optional().nullable(),
  tss: z.number().optional().nullable(),
  calories: z.number().int().optional().nullable(),
  elevationGain: z.number().int().optional().nullable(),
  addTags: z.array(z.string()).optional(),
  removeTags: z.array(z.string()).optional(),
  setLocalTags: z.array(z.string()).optional(),
  customMetrics: z.record(z.string(), z.any()).optional()
})

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Update workout details',
    description:
      'Updates a specific workout by ID. Supports renaming, changing types, and overriding metrics.',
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
              title: { type: 'string' },
              type: { type: 'string' },
              date: { type: 'string', format: 'date-time' },
              description: { type: 'string', nullable: true },
              durationSec: { type: 'number' },
              distanceMeters: { type: 'number', nullable: true },
              trainingLoad: { type: 'number', nullable: true },
              tss: { type: 'number', nullable: true },
              calories: { type: 'integer', nullable: true },
              elevationGain: { type: 'integer', nullable: true },
              addTags: { type: 'array', items: { type: 'string' } },
              removeTags: { type: 'array', items: { type: 'string' } },
              setLocalTags: { type: 'array', items: { type: 'string' } }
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
      404: { description: 'Workout not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['workout:write'])

  const userId = user.id
  const workoutId = getRouterParam(event, 'id')

  if (!workoutId) {
    throw createError({
      statusCode: 400,
      message: 'Workout ID is required'
    })
  }

  const body = await readValidatedBody(event, (b) => patchSchema.parse(b))
  const {
    title,
    type,
    date,
    description,
    durationSec,
    distanceMeters,
    trainingLoad,
    tss,
    calories,
    elevationGain,
    addTags,
    removeTags,
    setLocalTags,
    customMetrics
  } = body

  const invalidDate = () => createError({ statusCode: 400, message: 'Invalid date' })
  if (
    date !== undefined &&
    (Number.isNaN(new Date(date).getTime()) || startsWithImpossibleDay(date))
  ) {
    throw invalidDate()
  }

  // Without an offset it is the clock time of the athlete
  let newDate = date === undefined ? undefined : new Date(date)
  if (date && !/(?:[zZ]|T.*[+-]\d{2}:?\d{2})$/.test(date)) {
    newDate = parseWorkoutInstant(date, await getUserTimezone(userId))
    if (Number.isNaN(newDate.getTime())) throw invalidDate()
  }

  // Ensure workout belongs to user
  const workout = await workoutRepository.getById(workoutId, userId)

  if (!workout) {
    throw createError({
      statusCode: 404,
      message: 'Workout not found or access denied'
    })
  }

  const valueError = workoutValueError(
    { type, durationSec, distanceMeters, trainingLoad, tss, calories, elevationGain },
    workout
  )
  if (valueError) throw createError({ statusCode: 400, message: valueError })

  if (hasProtectedIntervalsTags(addTags) || hasProtectedIntervalsTags(removeTags)) {
    throw createError({
      statusCode: 400,
      message: 'Intervals tags are read-only. Only local tags can be edited.'
    })
  }

  if (
    setLocalTags &&
    normalizeTagList(setLocalTags, 'mixed').some((tag) => tag.startsWith('icu:'))
  ) {
    throw createError({
      statusCode: 400,
      message: 'Intervals tags are read-only. setLocalTags must not include icu: tags.'
    })
  }

  const hasTags = [addTags, removeTags, setLocalTags].some((tags) => tags !== undefined)
  // Each editor knows only its own values, and another one can have saved since the page was read.
  const merge = (stored: Workout) => ({
    ...(customMetrics !== undefined && {
      customMetrics: toPrismaInputJsonValue({
        ...(stored.customMetrics as Record<string, unknown> | null),
        ...customMetrics
      })
    }),
    ...(hasTags && {
      tags: mergeWorkoutTags((stored.tags as string[]) || [], {
        addLocalTags: addTags,
        removeTags,
        setLocalTags
      })
    })
  })

  if (Object.values(body).every((value) => value === undefined)) {
    return { success: true, workout }
  }

  try {
    const updatedWorkout = await editWorkout(
      userId,
      workout,
      {
        title,
        type,
        date: newDate,
        description,
        durationSec,
        distanceMeters,
        trainingLoad,
        tss,
        calories,
        elevationGain
      },
      {},
      customMetrics !== undefined || hasTags ? merge : undefined
    )

    return {
      success: true,
      workout: updatedWorkout
    }
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Error updating workout:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to update workout'
    })
  }
})
