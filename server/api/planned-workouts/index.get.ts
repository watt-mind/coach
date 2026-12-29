import { isPlannedNote } from '../../../shared/planned-note'
import { requireAuth } from '../../utils/auth-guard'
import { getEffectiveUserId } from '../../utils/coaching'
import { getUserLocalDate, getUserTimezone } from '../../utils/date'
import { plannedWorkoutRepository } from '../../utils/repositories/plannedWorkoutRepository'

defineRouteMeta({
  openAPI: {
    tags: ['Planned Workouts'],
    summary: 'List planned workouts',
    description: 'Returns upcoming planned workouts for the authenticated user.',
    inputSchema: [
      {
        name: 'limit',
        in: 'query',
        schema: { type: 'integer', default: 10 }
      },
      {
        name: 'startDate',
        in: 'query',
        schema: { type: 'string', format: 'date-time' }
      },
      {
        name: 'endDate',
        in: 'query',
        schema: { type: 'string', format: 'date-time' }
      },
      {
        name: 'independentOnly',
        in: 'query',
        schema: { type: 'boolean' }
      },
      {
        name: 'withoutStructure',
        in: 'query',
        description: 'Leaves out the steps and the settings snapshots.',
        schema: { type: 'boolean' }
      }
    ],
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
                  title: { type: 'string' },
                  date: { type: 'string', format: 'date-time' },
                  type: { type: 'string' },
                  isNote: { type: 'boolean' },
                  description: { type: 'string', nullable: true },
                  durationSec: { type: 'integer', nullable: true },
                  tss: { type: 'number', nullable: true },
                  trainingWeekId: { type: 'string', nullable: true }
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

  const query = getQuery(event)
  const limit = query.limit ? parseInt(query.limit as string) : undefined
  const startDate = query.startDate
    ? new Date(query.startDate as string)
    : getUserLocalDate(await getUserTimezone(userId))
  const endDate = query.endDate ? new Date(query.endDate as string) : undefined
  const independentOnly = query.independentOnly === 'true'
  const withSteps = query.withoutStructure !== 'true'

  const plannedWorkouts = await plannedWorkoutRepository.list(userId, {
    startDate,
    endDate,
    independentOnly,
    limit,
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
      completedWorkouts: { where: { isDuplicate: false }, select: { id: true }, take: 1 },
      startTime: true,
      structuredWorkout: withSteps,
      lastGenerationSettingsSnapshot: withSteps,
      createdFromSettingsSnapshot: withSteps,
      fuelingStrategy: true,
      targetArea: true,
      managedBy: true,
      trainingWeekId: true,
      syncStatus: true,
      modifiedLocally: true,
      shareToken: true,
      createdAt: true,
      updatedAt: true
    }
  })

  return plannedWorkouts.map((row) => {
    const { completedWorkouts, ...plan } = row as typeof row & {
      completedWorkouts: { id: string }[]
    }
    return { ...plan, isNote: isPlannedNote(plan), isDoneElsewhere: completedWorkouts.length > 0 }
  })
})
