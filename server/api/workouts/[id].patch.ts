import { z } from 'zod/v3'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { recalculateStressAfterDate } from '../../utils/calculate-workout-stress'
import { metabolicService } from '../../utils/services/metabolicService'
import { isNutritionTrackingEnabled } from '../../utils/nutrition/feature'
import { toPrismaInputJsonValue } from '../../utils/prisma-json'
import {
  hasProtectedIntervalsTags,
  mergeWorkoutTags,
  normalizeTagList
} from '../../utils/workout-tags'
import { getStressScore } from '../../../shared/training-load'
import { changedWorkoutFields } from '../../utils/workout-edits'
import { normalizeTSS } from '../../utils/normalize-tss'
import { pbDetectionService, sportCategory } from '../../utils/services/pbDetectionService'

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

  if (date !== undefined && Number.isNaN(new Date(date).getTime())) {
    throw createError({ statusCode: 400, message: 'Invalid date' })
  }

  // Ensure workout belongs to user
  const workout = await workoutRepository.getById(workoutId, userId)

  if (!workout) {
    throw createError({
      statusCode: 404,
      message: 'Workout not found or access denied'
    })
  }

  const updateData: any = {}
  if (title !== undefined) updateData.title = title
  if (type !== undefined) updateData.type = type
  if (date !== undefined) updateData.date = new Date(date)
  if (description !== undefined) updateData.description = description
  if (durationSec !== undefined) updateData.durationSec = durationSec
  if (distanceMeters !== undefined) updateData.distanceMeters = distanceMeters
  if (trainingLoad !== undefined) updateData.trainingLoad = trainingLoad
  if (tss !== undefined) updateData.tss = tss
  if (calories !== undefined) updateData.calories = calories
  if (elevationGain !== undefined) updateData.elevationGain = elevationGain
  if (customMetrics !== undefined) updateData.customMetrics = toPrismaInputJsonValue(customMetrics)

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

  if (addTags !== undefined || removeTags !== undefined || setLocalTags !== undefined) {
    updateData.tags = mergeWorkoutTags((workout.tags as string[]) || [], {
      addLocalTags: addTags,
      removeTags,
      setLocalTags
    })
  }

  if (Object.keys(updateData).length === 0) {
    return { success: true, workout }
  }

  // A stored TSS of 0 would hide the training load that was just entered.
  if (trainingLoad && tss === undefined && workout.tss === 0) updateData.tss = trainingLoad

  let storedEdits: string[] = workout.manuallyEditedFields ?? []
  const isLoadCleared =
    (tss === null && !trainingLoad) ||
    (trainingLoad === null && tss === undefined && workout.tss === null)
  if (isLoadCleared) {
    // Clearing a correction gives the load back to the provider, or to our calculation.
    const raw = workout.rawJson as { icu_training_load?: unknown } | null
    const providerLoad = workout.source === 'intervals' ? raw?.icu_training_load : null
    const unedited = storedEdits.includes('trainingLoad') ? null : workout.trainingLoad
    updateData.tss = null
    updateData.trainingLoad = typeof providerLoad === 'number' ? providerLoad : unedited
    storedEdits = storedEdits.filter((field) => field !== 'tss' && field !== 'trainingLoad')
  }

  const editedFields = changedWorkoutFields(workout, body)
  if (editedFields.length > 0 || isLoadCleared) {
    updateData.manuallyEditedFields = [...new Set([...storedEdits, ...editedFields])]
  }

  try {
    const updatedWorkout = await workoutRepository.update(workoutId, updateData)

    if (isLoadCleared && workout.source !== 'manual') {
      try {
        updatedWorkout.tss = (await normalizeTSS(workoutId, userId)).tss
      } catch (err) {
        console.error('[WorkoutUpdate] Failed to calculate the cleared load:', err)
      }
    }

    const isOtherSport = sportCategory(updatedWorkout.type) !== sportCategory(workout.type)
    if (!workout.isDuplicate && (isOtherSport || editedFields.includes('elevationGain'))) {
      await pbDetectionService.reconcileWorkout(userId, workoutId)
    }

    // Renaming or retagging leaves the analysis valid; the recorded numbers do not.
    const analysisInputsChanged =
      updatedWorkout.type !== workout.type ||
      updatedWorkout.date.getTime() !== workout.date.getTime() ||
      updatedWorkout.durationSec !== workout.durationSec ||
      getStressScore(updatedWorkout) !== getStressScore(workout) ||
      (updatedWorkout.distanceMeters || 0) !== (workout.distanceMeters || 0) ||
      (updatedWorkout.calories || 0) !== (workout.calories || 0) ||
      (updatedWorkout.elevationGain || 0) !== (workout.elevationGain || 0)
    if (analysisInputsChanged && (await workoutRepository.markAnalysisOutdated(workoutId))) {
      updatedWorkout.aiAnalysisStatus = 'OUTDATED'
    }

    // Fitness and fatigue depend on the date and load of every non-duplicate workout
    const dateChanged = updatedWorkout.date.getTime() !== workout.date.getTime()
    if (
      !workout.isDuplicate &&
      (dateChanged || getStressScore(updatedWorkout) !== getStressScore(workout))
    ) {
      try {
        const earliestDate = updatedWorkout.date < workout.date ? updatedWorkout.date : workout.date
        await recalculateStressAfterDate(userId, earliestDate)

        const loads = await prisma.workout.findUnique({
          where: { id: workoutId },
          select: { ctl: true, atl: true }
        })
        Object.assign(updatedWorkout, loads)
      } catch (err) {
        console.error('[WorkoutUpdate] Failed to recalculate training load:', err)
      }
    }

    // If type, date, load or energy (calories, duration) changed, recalculate fueling plans
    const hasCriticalChange =
      (type && type !== workout.type) ||
      (date && new Date(date).getTime() !== workout.date.getTime()) ||
      (calories !== undefined && calories !== workout.calories) ||
      (durationSec !== undefined && durationSec !== workout.durationSec) ||
      (trainingLoad !== undefined && trainingLoad !== workout.trainingLoad) ||
      (tss !== undefined && tss !== workout.tss)

    if (hasCriticalChange) {
      try {
        if (await isNutritionTrackingEnabled(userId)) {
          await metabolicService.refreshFuelingPlanForWorkout(userId, workout.date)

          // If date changed, also refresh the new date
          if (date && new Date(date).getTime() !== workout.date.getTime()) {
            await metabolicService.refreshFuelingPlanForWorkout(userId, new Date(date))
          }
        }
      } catch (err) {
        console.error('[WorkoutUpdate] Failed to trigger fueling regeneration:', err)
      }
    }

    return {
      success: true,
      workout: updatedWorkout
    }
  } catch (error) {
    console.error('Error updating workout:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to update workout'
    })
  }
})
