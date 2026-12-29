import type { Prisma } from '@prisma/client'
import { NOT_NOTE_WHERE } from '../../../utils/planned-sessions'
import { sortByStartTime } from '../../../utils/planned-start-time'
import { requireAuth } from '../../../utils/auth-guard'
import { getEffectiveUserId } from '../../../utils/coaching'
import { getUserTimezone, getUserLocalDate } from '../../../utils/date'
import { plannedWorkoutRepository } from '../../../utils/repositories/plannedWorkoutRepository'
import { WORKOUT_LOAD_SELECT, withTssOrigin } from '../../../../shared/training-load'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: "Get today's planned workouts",
    description:
      "Returns the planned workouts of the athlete's current date, completed ones included and notes left out, earliest first. A day without any gives an empty array.",
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  userId: { type: 'string' },
                  externalId: { type: 'string' },
                  date: { type: 'string', format: 'date-time' },
                  startTime: { type: 'string', nullable: true },
                  title: { type: 'string' },
                  description: { type: 'string', nullable: true },
                  type: { type: 'string', nullable: true },
                  category: { type: 'string', nullable: true },
                  durationSec: { type: 'integer', nullable: true },
                  distanceMeters: { type: 'number', nullable: true },
                  tss: { type: 'number', nullable: true },
                  workIntensity: { type: 'number', nullable: true },
                  completed: { type: 'boolean', nullable: true },
                  completionStatus: { type: 'string' },
                  structuredWorkout: { type: 'object', nullable: true },
                  lastGenerationSettingsSnapshot: { type: 'object', nullable: true },
                  createdFromSettingsSnapshot: { type: 'object', nullable: true },
                  fuelingStrategy: { type: 'string', nullable: true },
                  targetArea: { type: 'string', nullable: true },
                  managedBy: { type: 'string' },
                  trainingWeekId: { type: 'string', nullable: true },
                  syncStatus: { type: 'string', nullable: true },
                  modifiedLocally: { type: 'boolean' },
                  completedWorkouts: {
                    type: 'array',
                    description: 'The recorded activity, once the workout is done.',
                    items: {
                      type: 'object',
                      properties: {
                        id: { type: 'string' },
                        type: { type: 'string', nullable: true },
                        durationSec: { type: 'integer' },
                        tss: { type: 'number', nullable: true },
                        trainingLoad: { type: 'number', nullable: true },
                        hrLoad: { type: 'number', nullable: true },
                        trimp: { type: 'number', nullable: true }
                      }
                    }
                  }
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

  return sortByStartTime(workouts).map((plan) => ({
    ...plan,
    completedWorkouts: plan.completedWorkouts.map(withTssOrigin)
  }))
})
