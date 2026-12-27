import { storedSportTypes } from '../../../app/utils/activity-types'
import { WORKOUT_LOAD_SELECT, withTssOrigin } from '../../../shared/training-load'
import { requireAuth } from '../../utils/auth-guard'
import { getEffectiveUserId } from '../../utils/coaching'
import { parseTagQueryParam } from '../../utils/workout-tags'
import { workoutStreamRepository } from '../../utils/repositories/workoutStreamRepository'

defineRouteMeta({
  openAPI: {
    $global: {
      components: {
        schemas: {
          Workout: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              userId: { type: 'string' },
              externalId: { type: 'string' },
              source: { type: 'string' },
              oauthApp: {
                type: 'object',
                nullable: true,
                properties: {
                  name: { type: 'string', nullable: true },
                  sourceName: { type: 'string', nullable: true }
                }
              },
              date: { type: 'string', format: 'date-time' },
              title: { type: 'string' },
              description: { type: 'string', nullable: true },
              tags: { type: 'array', items: { type: 'string' } },
              type: { type: 'string', nullable: true },
              durationSec: { type: 'integer' },
              distanceMeters: { type: 'number', nullable: true },
              elevationGain: { type: 'integer', nullable: true },
              averageWatts: { type: 'integer', nullable: true },
              maxWatts: { type: 'integer', nullable: true },
              normalizedPower: { type: 'integer', nullable: true },
              averageHr: { type: 'integer', nullable: true },
              maxHr: { type: 'integer', nullable: true },
              tss: { type: 'number', nullable: true },
              intensity: { type: 'number', nullable: true },
              kilojoules: { type: 'integer', nullable: true },
              plannedMatchDisabled: {
                type: 'boolean',
                description: 'The athlete unlinked it, so nothing should match it to a planned one'
              },
              analysisOutdated: {
                type: 'boolean',
                description:
                  'Details only: new data invalidated the analysis, and no new one succeeded yet'
              },
              createdAt: { type: 'string', format: 'date-time' },
              updatedAt: { type: 'string', format: 'date-time' }
            }
          }
        }
      }
    },
    tags: ['Workouts'],
    summary: 'List workouts',
    description: 'Returns a list of workouts for the authenticated user or an athlete they coach.',
    security: [{ bearerAuth: [] }],
    inputSchema: [
      {
        name: 'compact',
        in: 'query',
        schema: { type: 'boolean', default: false },
        description: 'Return the reduced fields used by the web view.'
      },
      {
        name: 'limit',
        in: 'query',
        description: 'Maximum number of workouts to return',
        schema: { type: 'integer' }
      },
      {
        name: 'startDate',
        in: 'query',
        description: 'Filter workouts after this date (ISO 8601)',
        schema: { type: 'string', format: 'date-time' }
      },
      {
        name: 'endDate',
        in: 'query',
        description: 'Filter workouts before this date (ISO 8601)',
        schema: { type: 'string', format: 'date-time' }
      },
      {
        name: 'includeDuplicates',
        in: 'query',
        description: 'Whether to include duplicate workouts in the results',
        schema: { type: 'boolean' }
      },
      {
        name: 'type',
        in: 'query',
        description: 'Filter workouts by sport type',
        schema: { type: 'string' }
      },
      {
        name: 'tags',
        in: 'query',
        description: 'Filter workouts by comma-separated tags (ANY match)',
        schema: { type: 'string' }
      },
      {
        name: 'x-act-as-user',
        in: 'header',
        description: 'Athlete user ID to act as (for coaches)',
        schema: { type: 'string' }
      },
      {
        name: 'X-API-Key',
        in: 'header',
        description: 'API key for authentication',
        schema: { type: 'string' }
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
                $ref: '#/components/schemas/Workout'
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' }
    }
  }
})

export default defineEventHandler(async (event) => {
  // Check auth and scope
  const user = await requireAuth(event, ['workout:read'])

  // Still allow acting as another user if it's a session/api_key (full access)
  // or if we ever support scoped "act as"
  const userId = await getEffectiveUserId(event)

  const query = getQuery(event)
  const limit = query.limit ? parseInt(query.limit as string) : 50
  const offset = query.offset ? parseInt(query.offset as string) : 0
  const startDate = query.startDate ? new Date(query.startDate as string) : undefined
  const endDate = query.endDate ? new Date(query.endDate as string) : undefined
  const includeDuplicates = query.includeDuplicates === 'true'
  const sportType = query.type === 'all' ? undefined : (query.type as string)
  const tags = parseTagQueryParam(query.tags)

  const compact = query.compact === 'true'
  const workouts = await workoutRepository.getForUser(userId, {
    startDate,
    endDate,
    tags,
    limit,
    offset,
    includeDuplicates,
    where: sportType ? { type: { in: storedSportTypes([sportType]) } } : undefined,
    // Use select to optimize payload size (COACH-WATTS-7)
    // We explicitly exclude rawJson, aiAnalysis, and other large text fields
    select: compact
      ? {
          id: true,
          date: true,
          type: true,
          title: true,
          source: true,
          deviceName: true,
          durationSec: true,
          overallScore: true,
          aiAnalysisStatus: true,
          ...WORKOUT_LOAD_SELECT,
          manuallyEditedFields: true,
          tssEstimate: true,
          oauthApp: { select: { name: true, sourceName: true } }
        }
      : {
          id: true,
          userId: true,
          externalId: true,
          source: true,
          date: true,
          title: true,
          tags: true,
          type: true,
          durationSec: true,
          distanceMeters: true,
          elevationGain: true,
          averageWatts: true,
          maxWatts: true,
          averageHr: true,
          maxHr: true,
          averageCadence: true,
          maxCadence: true,
          ...WORKOUT_LOAD_SELECT,
          manuallyEditedFields: true,
          tssEstimate: true,
          intensity: true,
          overallScore: true,
          deviceName: true,
          oauthApp: {
            select: {
              name: true,
              sourceName: true
            }
          },
          aiAnalysisStatus: true,
          isDuplicate: true,
          plannedWorkoutId: true,
          autoLinkDisabledAt: true,
          summaryPolyline: true
        }
  })

  if (compact)
    return workouts.map((workout) => ({ ...withTssOrigin(workout), source: workout.source }))

  // Fetch LLM usage for these workouts
  const workoutIds = workouts.map((w) => w.id)

  const [streamPresence, llmUsages] =
    workoutIds.length > 0
      ? await Promise.all([
          workoutStreamRepository.findManyByWorkoutIds(workoutIds, {
            fields: []
          }),
          prisma.llmUsage.findMany({
            where: {
              entityId: { in: workoutIds },
              entityType: 'Workout',
              success: true
            },
            // The map below keeps the last row of an entry, so the newest one.
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              entityId: true,
              feedback: true,
              feedbackText: true
            }
          })
        ])
      : [new Map(), []]

  // Create a map for faster lookup
  const usageMap = new Map(llmUsages.map((u) => [u.entityId, u]))

  // Attach usage data to workouts
  return workouts.map(({ autoLinkDisabledAt, ...workout }) => {
    const usage = usageMap.get(workout.id)
    const stream = streamPresence.get(workout.id)
    return {
      ...withTssOrigin(workout),
      source: workout.source,
      plannedMatchDisabled: Boolean(autoLinkDisabledAt),
      streams: stream ? { id: stream.id } : null,
      llmUsageId: usage?.id,
      feedback: usage?.feedback,
      feedbackText: usage?.feedbackText
    }
  })
})
