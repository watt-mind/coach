import { getRouterParam } from 'h3'

import { isPlannedNote } from '../../../shared/planned-note'
import { requireAuth } from '../../utils/auth-guard'
import { getEffectiveUserId } from '../../utils/coaching'
import { prisma } from '../../utils/db'
import { plannedWorkoutRepository } from '../../utils/repositories/plannedWorkoutRepository'
import { sportSettingsRepository } from '../../utils/repositories/sportSettingsRepository'
import { workoutExportThresholds } from '../../utils/workout-export-settings'

defineRouteMeta({
  openAPI: {
    tags: ['Planned Workouts'],
    summary: 'Get planned workout',
    description: 'Returns details for a specific planned workout.',
    security: [{ bearerAuth: [] }],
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
                id: { type: 'string' },
                title: { type: 'string' },
                date: { type: 'string', format: 'date-time' },
                type: { type: 'string' },
                isNote: { type: 'boolean' },
                description: { type: 'string', nullable: true },
                durationSec: { type: 'integer', nullable: true },
                tss: { type: 'number', nullable: true }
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
  await requireAuth(event, ['workout:read'])
  const userId = await getEffectiveUserId(event)
  const workoutId = getRouterParam(event, 'id')

  if (!workoutId) {
    throw createError({
      statusCode: 400,
      message: 'Workout ID is required'
    })
  }

  try {
    const workout = await plannedWorkoutRepository.getById(workoutId, userId, {
      include: {
        completedWorkouts: {
          where: { isDuplicate: false },
          select: {
            id: true,
            title: true,
            date: true,
            type: true
          },
          orderBy: { date: 'desc' },
          take: 5
        }
      }
    })

    if (!workout) {
      throw createError({
        statusCode: 404,
        message: 'Workout not found'
      })
    }

    const [liveSportSettings, user] = await Promise.all([
      sportSettingsRepository.getForActivityType(userId, workout.type || ''),
      prisma.user.findUnique({ where: { id: userId }, select: { ftp: true } })
    ])
    return {
      ...workout,
      isNote: isPlannedNote(workout),
      exportThresholds: workoutExportThresholds({
        workout,
        liveSportSettings,
        liveUserFtp: user?.ftp
      })
    }
  } catch (error: any) {
    if (error.statusCode) {
      throw error
    }
    console.error('Error fetching planned workout:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to fetch planned workout'
    })
  }
})
