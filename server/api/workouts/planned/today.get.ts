import type { Prisma } from '@prisma/client'
import { NOT_NOTE_WHERE } from '../../../utils/planned-sessions'
import { requireAuth } from '../../../utils/auth-guard'
import { getEffectiveUserId } from '../../../utils/coaching'
import { getUserTimezone, getUserLocalDate } from '../../../utils/date'
import { plannedWorkoutRepository } from '../../../utils/repositories/plannedWorkoutRepository'
import { WORKOUT_LOAD_SELECT, withTssOrigin } from '../../../../shared/training-load'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: "Get today's planned workout",
    description: 'Returns the planned workout for the current date.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              nullable: true,
              properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                description: { type: 'string' },
                durationSec: { type: 'number' },
                tss: { type: 'number' },
                type: { type: 'string' },
                structuredWorkout: { type: 'object' },
                completedWorkouts: {
                  type: 'array',
                  description: 'The recorded activity, once the workout is done.'
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  await requireAuth(event, ['workout:read'])
  const userId = await getEffectiveUserId(event)

  // Get user's timezone-aware "today" (UTC midnight of their local date)
  const timezone = await getUserTimezone(userId)
  const today = getUserLocalDate(timezone)

  const completedWorkouts = {
    where: { isDuplicate: false },
    select: {
      id: true,
      type: true,
      durationSec: true,
      source: true,
      manuallyEditedFields: true,
      tssEstimate: true,
      ...WORKOUT_LOAD_SELECT
    },
    orderBy: { date: 'desc' }
  } as const
  type WithRecordings = Prisma.PlannedWorkoutGetPayload<{
    include: { completedWorkouts: typeof completedWorkouts }
  }>
  const workouts = (await plannedWorkoutRepository.list(userId, {
    where: { date: today, ...NOT_NOTE_WHERE },
    orderBy: [{ startTime: 'asc' }, { tss: 'desc' }],
    select: {
      id: true,
      userId: true,
      externalId: true,
      date: true,
      title: true,
      description: true,
      type: true,
      category: true,
      durationSec: true,
      distanceMeters: true,
      tss: true,
      workIntensity: true,
      completed: true,
      completionStatus: true,
      startTime: true,
      structuredWorkout: true,
      lastGenerationSettingsSnapshot: true,
      createdFromSettingsSnapshot: true,
      fuelingStrategy: true,
      targetArea: true,
      managedBy: true,
      trainingWeekId: true,
      syncStatus: true,
      modifiedLocally: true,
      completedWorkouts
    }
  })) as WithRecordings[]

  return workouts.map((plan) => ({
    ...plan,
    completedWorkouts: plan.completedWorkouts.map(withTssOrigin)
  }))
})
