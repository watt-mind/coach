import { requireAuth } from '../../../utils/auth-guard'
import { getEffectiveUserId } from '../../../utils/coaching'
import { getUserTimezone, getUserLocalDate } from '../../../utils/date'
import { plannedWorkoutRepository } from '../../../utils/repositories/plannedWorkoutRepository'
import { WORKOUT_LOAD_SELECT } from '../../../../shared/training-load'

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

  const workouts = await plannedWorkoutRepository.list(userId, {
    where: { date: today },
    orderBy: [{ startTime: 'asc' }, { tss: 'desc' }],
    include: {
      completedWorkouts: {
        where: { isDuplicate: false },
        select: { id: true, durationSec: true, ...WORKOUT_LOAD_SELECT },
        orderBy: { date: 'desc' },
        take: 1
      }
    }
  })

  return workouts
})
