import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { dispatchTask, getTaskRun, getTaskRunOutcome } from '../../utils/task-dispatcher'
import { RUN_DISTANCE_TYPE, withSportRecordTypes } from '../../../shared/personal-best-types'
import { bodyMetricResolver } from '../../utils/services/bodyMetricResolver'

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

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['performance:read'])

  const [user, reports, latestReport] = (await Promise.all([
    prisma.user.findUnique({
      where: { id: authUser.id },
      select: {
        id: true,
        name: true,
        ftp: true,
        weight: true,
        maxHr: true,
        nutritionTrackingEnabled: true,
        personalBestsBackfilledAt: true,
        runningRecordsV1At: true,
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
    }),
    prisma.report.findMany({
      where: {
        userId: authUser.id,
        type: 'ATHLETE_PROFILE',
        status: 'COMPLETED'
      },
      orderBy: { createdAt: 'desc' },
      take: 6, // Current one + 5 previous
      select: {
        analysisJson: true,
        createdAt: true
      }
    }),
    // The scores only change when a profile generation succeeds, so a newer failed one leaves
    // them out of date (CW-606).
    prisma.report.findFirst({
      where: { userId: authUser.id, type: 'ATHLETE_PROFILE' },
      orderBy: { createdAt: 'desc' },
      select: { status: true }
    })
  ])) as [any, any[], any]

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found'
    })
  }

  if (user) user.weight = (await bodyMetricResolver.resolveEffectiveWeight(user.id)).value

  let personalBestsPending = false
  let personalBestsFailed = false
  // A legacy worker can advance the shared timestamp during rollout or rollback.
  const outdatedRuns =
    user.runningRecordsV1At?.getTime() !== user.personalBestsBackfilledAt?.getTime() &&
    user.personalBests.some(({ type }: { type: string }) => RUN_DISTANCE_TYPE.test(type))
  if (!user.personalBestsBackfilledAt || outdatedRuns) {
    try {
      const hasStreamedWorkout = await prisma.workout.findFirst({
        where: {
          userId: user.id,
          isDuplicate: false,
          OR: [{ streams: { isNot: null } }, { streamsV2: { isNot: null } }]
        },
        select: { id: true }
      })
      if (hasStreamedWorkout) {
        const { id: runId } = await dispatchTask(
          'rebuild-personal-bests',
          { userId: user.id, mode: 'backfill' },
          {
            concurrencyKey: user.id,
            tags: [`user:${user.id}`],
            idempotencyKey:
              outdatedRuns && user.personalBestsBackfilledAt
                ? `pb-backfill:running-v1:${user.id}`
                : `pb-backfill:${user.id}`,
            idempotencyKeyTTL: '10m'
          }
        )
        // For ten minutes this is the earlier rebuild, also when that one has ended: only an
        // unfinished one sends the completion that the page waits for.
        const outcome = getTaskRunOutcome((await getTaskRun(runId).catch(() => null))?.status)
        personalBestsPending = outcome === 'running' || outcome === 'unknown'
        personalBestsFailed = outcome === 'failed'
        if (outcome === 'completed') {
          user.personalBests = await prisma.personalBest.findMany({
            where: { userId: user.id },
            select: personalBestSelect,
            orderBy: { type: 'asc' }
          })
        }
      }
    } catch (error) {
      personalBestsFailed = true
      console.warn('Failed to enqueue personal bests backfill during athlete profile load', {
        userId: user.id,
        error
      })
    }
  }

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

  return {
    user: {
      id: user.id,
      name: user.name,
      ftp: user.ftp,
      weight: user.weight,
      maxHr: user.maxHr,
      wkg: user.ftp && user.weight ? (user.ftp / user.weight).toFixed(2) : null
    },
    personalBests: withSportRecordTypes(user.personalBests),
    personalBestsPending,
    personalBestsFailed,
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
