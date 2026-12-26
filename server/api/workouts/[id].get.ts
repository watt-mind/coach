import { refreshRecordingZones } from '../../utils/recording-zones'
import { requireAuth } from '../../utils/auth-guard'
import { withPlanOfLeg } from '../../utils/plan-leg'
import { getUserTimezone, getStartOfLocalDateUTC, getEndOfLocalDateUTC } from '../../utils/date'
import { sportSettingsRepository } from '../../utils/repositories/sportSettingsRepository'
import { workoutStreamRepository } from '../../utils/repositories/workoutStreamRepository'
import { isAnalysisOutdated } from '../../../shared/analysis-status'
import { withSportRecordTypes } from '../../../shared/personal-best-types'
import { analyzePacingStrategy, lapSplitsForAthlete } from '../../utils/pacing'
import {
  buildWorkoutAnalysisFacts,
  buildWorkoutAnalysisFactsV2
} from '../../utils/workout-analysis-facts'
import { bodyMetricResolver } from '../../utils/services/bodyMetricResolver'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Get workout details',
    description: 'Returns the full details for a specific workout.',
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
            schema: { $ref: '#/components/schemas/Workout' }
          }
        }
      },
      404: { description: 'Workout not found' },
      401: { description: 'Unauthorized' }
    }
  }
})

const OAUTH_APP_SELECT = {
  id: true,
  name: true,
  sourceName: true,
  clientId: true
} as const

const LINKED_VERSION_SELECT = {
  id: true,
  title: true,
  date: true,
  source: true,
  deviceName: true,
  type: true,
  durationSec: true,
  distanceMeters: true,
  tss: true,
  isDuplicate: true,
  duplicateOf: true,
  externalId: true,
  oauthApp: {
    select: OAUTH_APP_SELECT
  }
} as const

const DETAIL_PLANNED_WORKOUT_SELECT = {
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
  completedWorkouts: { where: { isDuplicate: false }, select: { id: true }, take: 2 }
} as const

const WORKOUT_DETAIL_INCLUDE = {
  oauthApp: {
    select: OAUTH_APP_SELECT
  },
  duplicates: {
    select: LINKED_VERSION_SELECT
  },
  canonicalWorkout: {
    select: LINKED_VERSION_SELECT
  },
  plannedWorkout: {
    select: DETAIL_PLANNED_WORKOUT_SELECT
  },
  planAdherence: true,
  metricHistory: {
    orderBy: { createdAt: 'desc' as const }
  },
  personalBests: true,
  exercises: {
    include: {
      exercise: true,
      sets: {
        orderBy: {
          order: 'asc' as const
        }
      }
    },
    orderBy: {
      order: 'asc' as const
    }
  }
} as const

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['workout:read'])
  const includeStreams = getQuery(event).includeStreams !== 'false'

  const id = getRouterParam(event, 'id')

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Workout ID or Date is required'
    })
  }

  let workout: any = null

  // Check if ID is a date string (YYYY-MM-DD)
  if (/^\d{4}-\d{2}-\d{2}$/.test(id)) {
    const dateObj = new Date(`${id}T00:00:00Z`)
    if (!isNaN(dateObj.getTime())) {
      const timezone = await getUserTimezone(user.id)
      // Find workouts for this date. If there are multiple, get the most recent one (non-duplicate).
      workout = await prisma.workout.findFirst({
        where: {
          userId: user.id,
          date: {
            gte: getStartOfLocalDateUTC(timezone, id),
            lte: getEndOfLocalDateUTC(timezone, id)
          },
          isDuplicate: false
        },
        orderBy: { createdAt: 'desc' },
        include: WORKOUT_DETAIL_INCLUDE
      })
    }
  }

  // Fallback to searching by UUID if not found by date or if not a date string
  if (!workout) {
    workout = await workoutRepository.getById(id, user.id, {
      include: WORKOUT_DETAIL_INCLUDE
    })
  }

  if (!workout) {
    throw createError({
      statusCode: 404,
      message: 'Workout not found'
    })
  }

  const leg = await withPlanOfLeg(workout)
  workout = leg.workout

  const [llmUsage, prevWorkout, nextWorkout, sportSettings, storedStreams] = await Promise.all([
    prisma.llmUsage.findFirst({
      where: {
        entityId: workout.id,
        entityType: 'Workout',
        success: true
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        feedback: true,
        feedbackText: true
      }
    }),
    prisma.workout.findFirst({
      where: {
        userId: user.id,
        isDuplicate: false,
        OR: [{ date: { lt: workout.date } }, { date: workout.date, id: { lt: workout.id } }]
      },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      select: { id: true }
    }),
    prisma.workout.findFirst({
      where: {
        userId: user.id,
        isDuplicate: false,
        OR: [{ date: { gt: workout.date } }, { date: workout.date, id: { gt: workout.id } }]
      },
      orderBy: [{ date: 'asc' }, { id: 'asc' }],
      select: { id: true }
    }),
    sportSettingsRepository.getForActivityType(user.id, workout.type || ''),
    includeStreams ? workoutStreamRepository.findByWorkoutId(workout.id) : Promise.resolve(null)
  ])

  const userProfile = {
    ftp: user.ftp,
    lthr: user.lthr,
    maxHr: user.maxHr,
    weight: (await bodyMetricResolver.resolveEffectiveWeight(user.id, user)).value,
    weightUnits: user.weightUnits,
    distanceUnits: user.distanceUnits,
    language: user.language
  }

  const streams = storedStreams && {
    ...storedStreams,
    ...refreshRecordingZones(event, user.id, workout, storedStreams, sportSettings).updates,
    lapSplits: lapSplitsForAthlete(storedStreams, userProfile.distanceUnits, workout.type)
  }
  if (streams) {
    workout.streams = streams
  }

  const analysisFacts = buildWorkoutAnalysisFacts({
    workout: workout as any,
    sportSettings,
    plannedWorkout: (workout as any).plannedWorkout,
    userProfile: userProfile || undefined
  })
  const analysisFactsV2 = buildWorkoutAnalysisFactsV2({
    workout: workout as any,
    sportSettings,
    plannedWorkout: (workout as any).plannedWorkout,
    userProfile: userProfile || undefined
  })

  if (streams && Array.isArray(storedStreams?.lapSplits) && storedStreams.lapSplits.length > 0) {
    streams.pacingStrategy = analyzePacingStrategy(storedStreams.lapSplits, analysisFactsV2) as any
  }

  return {
    ...workout,
    plannedMatchDisabled: Boolean(workout.autoLinkDisabledAt),
    isPlanComparable: leg.isPlanComparable,
    analysisOutdated: isAnalysisOutdated(workout),
    personalBests: withSportRecordTypes(workout.personalBests ?? []),
    streams,
    analysisFacts,
    analysisFactsV2,
    llmUsageId: llmUsage?.id,
    feedback: llmUsage?.feedback,
    feedbackText: llmUsage?.feedbackText,
    prevWorkoutId: prevWorkout?.id,
    nextWorkoutId: nextWorkout?.id
  }
})
