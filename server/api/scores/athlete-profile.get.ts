import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { pbDetectionService } from '../../utils/services/pbDetectionService'
import { attachStreamsToWorkouts } from '../../utils/repositories/workoutStreamRepository'

const personalBestSelect = {
  id: true,
  type: true,
  category: true,
  value: true,
  unit: true,
  date: true,
  workoutId: true,
  metadata: true,
  workout: {
    select: {
      averageHr: true,
      averageCadence: true
    }
  }
} as const

async function ensurePersonalBestsBackfilled(userId: string) {
  const workouts = await prisma.workout.findMany({
    where: {
      userId,
      isDuplicate: false,
      OR: [{ streams: { isNot: null } }, { streamsV2: { isNot: null } }]
    },
    orderBy: { date: 'asc' },
    select: {
      id: true,
      userId: true,
      type: true,
      date: true,
      elevationGain: true,
      averageHr: true,
      averageCadence: true,
      maxHr: true,
      maxCadence: true
    }
  })

  // pbDetectionService.detectPBs only reads streams.time/watts/distance off each
  // workout (peak power + fastest-distance-segment detection) -- the mandatory
  // baseline (time/heartrate/watts/velocity/lat/lng/hrZoneTimes/powerZoneTimes)
  // already covers time/watts, so only `distance` needs to be requested here.
  // This avoids pulling every per-second stream array (and JSON blob) for a
  // user's entire workout history, which was the CW-224 slow query.
  const workoutsWithStreams = await attachStreamsToWorkouts(workouts, { fields: ['distance'] })

  for (const workout of workoutsWithStreams) {
    if (!workout.streams) continue
    await pbDetectionService.detectPBs(workout, prisma)
  }

  await prisma.user.update({
    where: { id: userId },
    data: { personalBestsBackfilledAt: new Date() }
  })
}

defineRouteMeta({
  openAPI: {
    tags: ['Scores'],
    summary: 'Get athlete profile scores',
    description: 'Returns the current athlete profile scores and explanations.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                user: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    name: { type: 'string', nullable: true },
                    ftp: { type: 'integer', nullable: true },
                    weight: { type: 'number', nullable: true },
                    maxHr: { type: 'integer', nullable: true },
                    wkg: { type: 'string', nullable: true }
                  }
                },
                scores: {
                  type: 'object',
                  properties: {
                    currentFitness: { type: 'integer', nullable: true },
                    recoveryCapacity: { type: 'integer', nullable: true },
                    nutritionCompliance: { type: 'integer', nullable: true },
                    trainingConsistency: { type: 'integer', nullable: true },
                    lastUpdated: { type: 'string', format: 'date-time', nullable: true },
                    lastUpdateFailed: { type: 'boolean' }
                  }
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      404: { description: 'User not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['performance:read'])

  const user = (await prisma.user.findUnique({
    where: { id: authUser.id },
    select: {
      id: true,
      name: true,
      ftp: true,
      weight: true,
      maxHr: true,
      nutritionTrackingEnabled: true,
      personalBestsBackfilledAt: true,
      currentFitnessScore: true,
      recoveryCapacityScore: true,
      nutritionComplianceScore: true,
      trainingConsistencyScore: true,
      profileLastUpdated: true,
      currentFitnessExplanation: true,
      recoveryCapacityExplanation: true,
      nutritionComplianceExplanation: true,
      trainingConsistencyExplanation: true,
      currentFitnessExplanationJson: true,
      recoveryCapacityExplanationJson: true,
      nutritionComplianceExplanationJson: true,
      trainingConsistencyExplanationJson: true,
      personalBests: {
        select: personalBestSelect,
        orderBy: { type: 'asc' }
      }
    }
  })) as any

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found'
    })
  }

  if (!user.personalBestsBackfilledAt) {
    try {
      await ensurePersonalBestsBackfilled(user.id)
      user.personalBests = await prisma.personalBest.findMany({
        where: { userId: user.id },
        select: personalBestSelect,
        orderBy: { type: 'asc' }
      })
    } catch (error) {
      console.warn('Failed to backfill personal bests during athlete profile load', {
        userId: user.id,
        error
      })
    }
  }

  // Fetch historical scores from reports
  const reports = await prisma.report.findMany({
    where: {
      userId: user.id,
      type: 'ATHLETE_PROFILE',
      status: 'COMPLETED'
    },
    orderBy: { createdAt: 'desc' },
    take: 6, // Current one + 5 previous
    select: {
      analysisJson: true,
      createdAt: true
    }
  })

  const history = reports
    .map((r) => {
      const json = r.analysisJson as any
      return {
        date: r.createdAt,
        currentFitness: json?.athlete_scores?.current_fitness,
        recoveryCapacity: json?.athlete_scores?.recovery_capacity,
        nutritionCompliance:
          user.nutritionTrackingEnabled === false
            ? null
            : json?.athlete_scores?.nutrition_compliance,
        trainingConsistency: json?.athlete_scores?.training_consistency
      }
    })
    .reverse()

  // The scores only change when a profile generation succeeds, so a newer failed one leaves
  // them out of date (CW-606).
  const latestReport = await prisma.report.findFirst({
    where: { userId: user.id, type: 'ATHLETE_PROFILE' },
    orderBy: { createdAt: 'desc' },
    select: { status: true }
  })

  return {
    user: {
      id: user.id,
      name: user.name,
      ftp: user.ftp,
      weight: user.weight,
      maxHr: user.maxHr,
      wkg: user.ftp && user.weight ? (user.ftp / user.weight).toFixed(2) : null
    },
    personalBests: user.personalBests,
    scores: {
      currentFitness: user.currentFitnessScore,
      currentFitnessExplanation: user.currentFitnessExplanation,
      currentFitnessExplanationJson: user.currentFitnessExplanationJson,
      recoveryCapacity: user.recoveryCapacityScore,
      recoveryCapacityExplanation: user.recoveryCapacityExplanation,
      recoveryCapacityExplanationJson: user.recoveryCapacityExplanationJson,
      nutritionCompliance:
        user.nutritionTrackingEnabled === false ? null : user.nutritionComplianceScore,
      nutritionComplianceExplanation:
        user.nutritionTrackingEnabled === false ? null : user.nutritionComplianceExplanation,
      nutritionComplianceExplanationJson:
        user.nutritionTrackingEnabled === false ? null : user.nutritionComplianceExplanationJson,
      trainingConsistency: user.trainingConsistencyScore,
      trainingConsistencyExplanation: user.trainingConsistencyExplanation,
      trainingConsistencyExplanationJson: user.trainingConsistencyExplanationJson,
      lastUpdated: user.profileLastUpdated,
      lastUpdateFailed: latestReport?.status === 'FAILED'
    },
    history
  }
})
